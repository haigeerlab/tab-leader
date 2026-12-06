// src/env.ts
/**
* Build the environment from browser globals. Returns null outside a browser (SSR, Node).
* Only called from `start()`, never at module load.
*/
function browserEnv() {
	if (typeof window === "undefined") return null;
	const win = window;
	return {
		window: win,
		document: typeof document === "undefined" ? null : document,
		navigator: typeof navigator === "undefined" ? null : navigator,
		get localStorage() {
			return win.localStorage;
		},
		now: () => Date.now(),
		setTimeout: (fn, ms) => win.setTimeout(fn, ms),
		clearTimeout: (id) => win.clearTimeout(id)
	};
}
/** The lock manager, or null when Web Locks are unavailable. */
function lockManager(env) {
	try {
		const nav = env.navigator;
		return nav && nav.locks && typeof nav.locks.request === "function" ? nav.locks : null;
	} catch (_unused) {
		return null;
	}
}
/** localStorage if it can be written, read back and removed (R1); otherwise null. */
function usableStorage(env, probeKey) {
	let storage;
	try {
		storage = env.localStorage;
	} catch (_unused2) {
		return null;
	}
	if (!storage) return null;
	try {
		storage.setItem(probeKey, "1");
		const ok = storage.getItem(probeKey) === "1";
		storage.removeItem(probeKey);
		return ok ? storage : null;
	} catch (_unused3) {
		return null;
	}
}
/**
* Read and parse JSON. A missing key reads as `null`, corrupt content as `undefined`;
* only a throwing storage reports failure.
*/
function readJson(storage, key) {
	let raw;
	try {
		raw = storage.getItem(key);
	} catch (_unused4) {
		return { ok: false };
	}
	if (raw === null) return {
		ok: true,
		value: null
	};
	try {
		return {
			ok: true,
			value: JSON.parse(raw)
		};
	} catch (_unused5) {
		return {
			ok: true,
			value: void 0
		};
	}
}
function writeJson(storage, key, value) {
	try {
		storage.setItem(key, JSON.stringify(value));
		return true;
	} catch (_unused6) {
		return false;
	}
}
function removeKey(storage, key) {
	try {
		storage.removeItem(key);
		return true;
	} catch (_unused7) {
		return false;
	}
}
/** Unique enough per tab without `crypto` (R16). */
function createTabId(now) {
	return now.toString(36) + Math.random().toString(36).slice(2);
}
function isRecord(value) {
	return typeof value === "object" && value !== null;
}
// src/lease.ts
/** localStorage lease mode (R9–R11). Best effort: localStorage has no atomic compare-and-set. */
function createLeaseDriver(core) {
	const leaseKey = core.name + ":lease";
	let competing = false;
	let acquiring = false;
	/** `exp` is set only for another tab's expired lease (state 'free'), else 0. */
	function readLease() {
		const read = readJson(core.storage, leaseKey);
		if (!read.ok) return {
			state: "failed",
			exp: 0
		};
		const lease = read.value;
		if (!isRecord(lease) || typeof lease.exp !== "number") return {
			state: "free",
			exp: 0
		};
		const own = lease.tab === core.tabId && lease.gen === core.gen;
		if (lease.exp <= core.env.now()) return own ? {
			state: "stale",
			exp: 0
		} : {
			state: "free",
			exp: lease.exp
		};
		return {
			state: own ? "mine" : "held",
			exp: 0
		};
	}
	function leaseState() {
		return readLease().state;
	}
	function writeLease() {
		return writeJson(core.storage, leaseKey, {
			tab: core.tabId,
			gen: core.gen,
			exp: core.env.now() + core.settings.leaseTtl
		});
	}
	/**
	* `due`: when the renewal tick that calls this was meant to run (other triggers pass the current time).
	* Another tab's lease that expired only after `due` expired while our own timer was overdue: its holder was
	* probably throttled just like us (every hidden tab wakes at the same moment, in no fixed order), so leave it
	* for one more tick to renew or confirm; take it at the next tick if it is still there (R10).
	*/
	function tryAcquire(due = core.env.now()) {
		if (!competing || acquiring || core.state !== "waiting") return;
		const current = readLease();
		if (current.state === "failed") return core.degrade();
		if (current.state === "held") return;
		if (current.exp > due) return;
		if (!writeLease()) return core.degrade();
		confirmLater();
	}
	/**
	* Read back after a moment: when two tabs write at once, the last writer wins (R10).
	* Background throttling can delay the read-back past `exp`; if the lease is still ours, nobody overwrote
	* it, so we won: renew it, then lead.
	*/
	function confirmLater() {
		acquiring = true;
		core.later(() => {
			acquiring = false;
			if (core.state !== "waiting") return;
			const confirmed = leaseState();
			if (confirmed === "failed") core.degrade();
			else if (confirmed === "stale" && !writeLease()) core.degrade();
			else if (confirmed === "mine" || confirmed === "stale") core.becomeLeader();
		}, core.settings.leaseConfirmDelay);
	}
	/** R17: overwrite the lease whoever holds it, confirm, and keep competing as usual if that fails. */
	function takeOver() {
		core.newGeneration();
		competing = true;
		acquiring = false;
		if (!writeLease()) return core.degrade();
		confirmLater();
		loop();
	}
	/** Leader: renew after checking ownership. Follower: try to acquire. (R10, R11) */
	function loop() {
		const due = core.env.now() + core.settings.leaseRenewInterval;
		core.later(() => {
			if (core.state === "leader") {
				if (!verify()) return;
				if (!writeLease()) return core.degrade();
			} else tryAcquire(due);
			loop();
		}, core.settings.leaseRenewInterval);
	}
	/**
	* Leader still owns the lease? Otherwise lose leadership (or degrade if storage failed).
	* A lease that expired while throttled timers kept us from renewing is still ours if nobody overwrote it:
	* renew it at once instead of stepping down (R11).
	*/
	function verify() {
		const current = leaseState();
		if (current === "mine") return true;
		if (current === "stale") {
			if (writeLease()) return true;
			core.degrade();
			return false;
		}
		if (current === "failed") core.degrade();
		else core.lose();
		return false;
	}
	return {
		join() {
			competing = true;
			acquiring = false;
			tryAcquire();
			loop();
		},
		leave() {
			competing = false;
			acquiring = false;
			const read = readJson(core.storage, leaseKey);
			if (read.ok && isRecord(read.value) && read.value.tab === core.tabId) removeKey(core.storage, leaseKey);
		},
		verify,
		onActive() {
			if (core.state === "leader") verify();
			else tryAcquire();
		},
		onStorage(key) {
			if (key !== leaseKey || !competing) return;
			if (core.state === "leader") verify();
			else tryAcquire();
		},
		takeOver,
		rejoinDelay: core.settings.leaseRenewInterval
	};
}
// src/locks.ts
function asAlive(value) {
	return isRecord(value) && typeof value.tab === "string" && typeof value.at === "number" ? {
		tab: value.tab,
		at: value.at
	} : null;
}
/** Web Locks mode (R4–R8): hold the lock while leader; alive record + steal to take over a frozen leader. */
function createLocksDriver(core) {
	const aliveKey = core.name + ":alive";
	let release = null;
	/** Time of this tab's last alive write in the current term; null before the first write. */
	let lastWrite = null;
	function request(steal) {
		const myGen = core.gen;
		/** Whether the browser ever ran our callback, i.e. granted the lock. */
		let granted = false;
		core.locks.request(core.name, steal ? { steal: true } : {}, () => {
			granted = true;
			if (myGen !== core.gen || core.state !== "waiting") return void 0;
			return new Promise((resolve) => {
				release = resolve;
				lastWrite = null;
				core.becomeLeader(steal);
				if (core.state === "leader" && myGen === core.gen) beat();
			});
		}).then(() => {}, () => {
			if (myGen !== core.gen) return;
			if (!granted) core.degrade();
			else core.lose();
		});
		if (!steal) watch();
	}
	/** Leader: write the alive record (R5), first checking it was not taken over. */
	function writeAlive() {
		const storage = core.storage;
		if (!storage) return true;
		if (lastWrite !== null) {
			const read = readJson(storage, aliveKey);
			const record = read.ok ? asAlive(read.value) : null;
			if (record && record.tab !== core.tabId && record.at >= lastWrite) {
				core.lose();
				return false;
			}
		}
		const at = core.env.now();
		if (writeJson(storage, aliveKey, {
			tab: core.tabId,
			at
		})) lastWrite = at;
		return true;
	}
	function beat() {
		if (!writeAlive()) return;
		core.later(beat, core.settings.aliveInterval);
	}
	/** Follower: check periodically whether the leader stalled (R6). */
	function watch() {
		core.later(() => {
			if (core.state !== "waiting") return;
			if (!checkStall()) watch();
		}, core.settings.aliveInterval);
	}
	function checkStall() {
		const storage = core.storage;
		if (!storage || core.state !== "waiting") return false;
		const read = readJson(storage, aliveKey);
		const record = read.ok ? asAlive(read.value) : null;
		const now = core.env.now();
		if (!record || record.at > now || now - record.at <= core.settings.stallTimeout) return false;
		steal();
		return true;
	}
	/** Take the lock from its holder (R6 stall takeover, R17 requestLeadership). */
	function steal() {
		core.newGeneration();
		request(true);
	}
	return {
		join: () => request(false),
		leave() {
			if (release) {
				release();
				release = null;
			}
		},
		verify: () => true,
		onActive() {
			if (core.state === "leader") writeAlive();
			else checkStall();
		},
		onStorage: () => {},
		takeOver: steal,
		rejoinDelay: 0
	};
}
// src/core.ts
const DEFAULTS = {
	leaseTtl: 15e4,
	leaseRenewInterval: 6e4,
	leaseConfirmDelay: 50,
	aliveInterval: 6e4,
	stallTimeout: 18e4
};
function soloDriver(core) {
	return {
		join: () => core.becomeLeader(),
		leave: () => {},
		verify: () => true,
		onActive: () => {},
		onStorage: () => {},
		takeOver: () => {},
		rejoinDelay: 0
	};
}
function createCore(options, hooks) {
	var _options$leaseTtl, _options$leaseRenewIn, _options$leaseConfirm, _options$aliveInterva, _options$stallTimeout;
	const name = options.name;
	const strategy = options.strategy || "auto";
	const settings = {
		leaseTtl: (_options$leaseTtl = options.leaseTtl) !== null && _options$leaseTtl !== void 0 ? _options$leaseTtl : DEFAULTS.leaseTtl,
		leaseRenewInterval: (_options$leaseRenewIn = options.leaseRenewInterval) !== null && _options$leaseRenewIn !== void 0 ? _options$leaseRenewIn : DEFAULTS.leaseRenewInterval,
		leaseConfirmDelay: (_options$leaseConfirm = options.leaseConfirmDelay) !== null && _options$leaseConfirm !== void 0 ? _options$leaseConfirm : DEFAULTS.leaseConfirmDelay,
		aliveInterval: (_options$aliveInterva = options.aliveInterval) !== null && _options$aliveInterva !== void 0 ? _options$aliveInterva : DEFAULTS.aliveInterval,
		stallTimeout: (_options$stallTimeout = options.stallTimeout) !== null && _options$stallTimeout !== void 0 ? _options$stallTimeout : DEFAULTS.stallTimeout
	};
	let env = null;
	let started = false;
	let state = "idle";
	let mode = "none";
	let gen = 0;
	let notifiedLeader = false;
	let tookOver = false;
	let storage = null;
	let locks = null;
	let tabId = "";
	let driver = null;
	let timers = [];
	const listeners = [];
	function clearTimers() {
		const e = env;
		for (const id of timers) e.clearTimeout(id);
		timers = [];
	}
	/** Invalidate every pending callback of the current generation. */
	function bump() {
		gen++;
		clearTimers();
	}
	function call(fn) {
		if (!fn) return;
		try {
			fn();
		} catch (error) {
			env.setTimeout(() => {
				throw error;
			}, 0);
		}
	}
	function notify(leader) {
		if (notifiedLeader === leader) return;
		notifiedLeader = leader;
		call(leader ? hooks.onLeader : hooks.onFollower);
	}
	const core = {
		name,
		get env() {
			return env;
		},
		get tabId() {
			return tabId;
		},
		settings,
		get storage() {
			return storage;
		},
		get locks() {
			return locks;
		},
		get gen() {
			return gen;
		},
		get state() {
			return state;
		},
		later(fn, ms) {
			const myGen = gen;
			const id = env.setTimeout(() => {
				timers = timers.filter((t) => t !== id);
				if (myGen === gen) fn();
			}, ms);
			timers.push(id);
		},
		newGeneration() {
			bump();
		},
		becomeLeader(takeover) {
			if (state !== "waiting") return;
			state = "leader";
			tookOver = !!takeover;
			notify(true);
		},
		lose() {
			if (state !== "leader" && state !== "waiting") return;
			bump();
			notify(false);
			driver.leave();
			join();
		},
		degrade() {
			if (mode === "solo" || state === "destroyed" || state === "suspended") return;
			bump();
			notify(false);
			if (mode === "locks" && storage) {
				mode = "lease";
				driver = createLeaseDriver(core);
			} else {
				mode = "solo";
				driver = soloDriver(core);
			}
			join();
		}
	};
	function join() {
		state = "waiting";
		driver.join();
	}
	function listen(target, type, fn) {
		const t = target === "window" ? env.window : env.document;
		if (!t) return;
		t.addEventListener(type, fn);
		listeners.push({
			target,
			type,
			fn
		});
	}
	function suspend() {
		if (state !== "waiting" && state !== "leader") return;
		bump();
		notify(false);
		driver.leave();
		state = "suspended";
	}
	function onActive() {
		if (state === "waiting" || state === "leader") driver.onActive();
		if (hooks.onActive) hooks.onActive();
	}
	function start() {
		if (started) return;
		started = true;
		env = options.env || browserEnv();
		if (!env) return;
		tabId = createTabId(env.now());
		locks = strategy === "auto" ? lockManager(env) : null;
		storage = strategy === "solo" ? null : usableStorage(env, name + ":probe");
		if (locks) {
			mode = "locks";
			driver = createLocksDriver(core);
		} else if (storage) {
			mode = "lease";
			driver = createLeaseDriver(core);
		} else {
			mode = "solo";
			driver = soloDriver(core);
		}
		listen("window", "pagehide", suspend);
		listen("window", "pageshow", (event) => {
			if ((event === null || event === void 0 ? void 0 : event.persisted) && state === "suspended") {
				join();
				onActive();
			}
		});
		listen("window", "focus", onActive);
		listen("document", "visibilitychange", () => {
			const doc = env.document;
			if (doc && doc.visibilityState === "visible") onActive();
		});
		listen("window", "storage", (event) => {
			const key = event === null || event === void 0 ? void 0 : event.key;
			if (typeof key === "string" && (state === "waiting" || state === "leader")) driver.onStorage(key);
		});
		join();
	}
	function relinquish() {
		if (state !== "leader" || mode === "solo") return;
		bump();
		notify(false);
		driver.leave();
		state = "waiting";
		const delay = driver.rejoinDelay;
		if (delay > 0) core.later(() => join(), delay);
		else join();
	}
	/** R17: only while competing and not yet the leader; no effect in solo mode. */
	function requestLeadership() {
		if (state !== "waiting" || mode === "solo") return;
		driver.takeOver();
	}
	function destroy() {
		if (state === "destroyed") return;
		started = true;
		if (env) {
			bump();
			notify(false);
			if (driver && (state === "waiting" || state === "leader")) driver.leave();
			for (const l of listeners.splice(0)) {
				const t = l.target === "window" ? env.window : env.document;
				if (t) t.removeEventListener(l.type, l.fn);
			}
		}
		state = "destroyed";
	}
	return {
		start,
		relinquish,
		requestLeadership,
		destroy,
		get isLeader() {
			return state === "leader";
		},
		get tookOver() {
			return tookOver;
		},
		get mode() {
			return mode;
		},
		verify() {
			if (state !== "leader") return false;
			return driver.verify() && state === "leader";
		},
		get storage() {
			return storage;
		},
		get env() {
			return env;
		}
	};
}
// src/leader.ts
/** Elect one leader among same-origin tabs sharing `options.name`. Call `start()` to begin. */
function createTabLeader(options) {
	const core = createCore(options, {
		onLeader: options.onLeader,
		onFollower: options.onFollower
	});
	return {
		start: core.start,
		relinquish: core.relinquish,
		requestLeadership: core.requestLeadership,
		destroy: core.destroy,
		get isLeader() {
			return core.isLeader;
		},
		get mode() {
			return core.mode;
		}
	};
}
// src/interval.ts
/** Fixed delay before asking `canRun` again after a skip (I7 step 4). */
const RETRY_DELAY = 1e3;
/**
* After taking the lock over (Web Locks steal), wait this long before the first tick. The previous holder
* may still run at the same moment (all tabs woken together by background throttling), and its write to
* `${name}:last` takes a few milliseconds to reach this tab's localStorage.
*/
const TAKEOVER_DELAY = 1e3;
/** Run `options.run` at most once per `options.interval` across all tabs sharing `options.name`. */
function createTabInterval(options) {
	const { interval, run, key, canRun } = options;
	const lastKey = options.name + ":last";
	let memory = null;
	let timer = null;
	/** Bumped whenever leadership changes, so a stale timer cannot act. */
	let term = 0;
	/** Waiting out TAKEOVER_DELAY: no tick runs until it has passed. */
	let settling = false;
	const core = createCore(options, {
		onLeader() {
			term++;
			if (!core.tookOver) return tick();
			settling = true;
			const myTerm = term;
			clear();
			timer = core.env.setTimeout(() => {
				timer = null;
				if (myTerm !== term) return;
				settling = false;
				tick();
			}, TAKEOVER_DELAY);
		},
		onFollower() {
			term++;
			settling = false;
			clear();
		},
		onActive: () => tick()
	});
	function clear() {
		if (timer !== null && core.env) core.env.clearTimeout(timer);
		timer = null;
	}
	function schedule(delay) {
		clear();
		const myTerm = term;
		timer = core.env.setTimeout(() => {
			timer = null;
			if (myTerm === term) tick();
		}, delay);
	}
	/** Shared record from storage; falls back to memory when storage fails or holds garbage (I5). */
	function readLast() {
		const storage = core.storage;
		if (!storage) return memory;
		const read = readJson(storage, lastKey);
		if (!read.ok) return memory;
		if (read.value === null) return null;
		const v = read.value;
		return isRecord(v) && typeof v.at === "number" && typeof v.id === "string" ? {
			at: v.at,
			id: v.id
		} : memory;
	}
	function writeLast(value) {
		memory = value;
		if (core.storage) writeJson(core.storage, lastKey, value);
	}
	function currentId(last) {
		if (!key) return "";
		try {
			return String(key());
		} catch (_unused) {
			return last ? last.id : memory ? memory.id : "";
		}
	}
	function fire() {
		try {
			Promise.resolve(run()).catch(() => {});
		} catch (_unused2) {}
	}
	/** Only a strict `false` skips; a throwing canRun() counts as true (I7 step 3). */
	function blocked() {
		if (!canRun) return false;
		try {
			return canRun() === false;
		} catch (_unused3) {
			return false;
		}
	}
	function tick() {
		if (settling || !core.isLeader || !core.verify()) return;
		if (blocked()) {
			schedule(RETRY_DELAY);
			return;
		}
		const last = readLast();
		const id = currentId(last);
		const now = core.env.now();
		let lastAt = last ? last.at : now;
		const rolledBack = last !== null && now < last.at;
		if (last === null || last.id !== id || !rolledBack && now - last.at >= interval) {
			writeLast({
				at: now,
				id
			});
			lastAt = now;
			fire();
		} else if (rolledBack) {
			writeLast({
				at: now,
				id: last.id
			});
			lastAt = now;
		}
		schedule(Math.max(0, lastAt + interval - now));
	}
	return {
		start: core.start,
		check: () => tick(),
		destroy() {
			term++;
			settling = false;
			clear();
			core.destroy();
		},
		get isLeader() {
			return core.isLeader;
		},
		get mode() {
			return core.mode;
		}
	};
}
export { createTabInterval, createTabLeader };
