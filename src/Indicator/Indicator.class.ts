// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 LuxAlgo

import { transpile } from '../transpiler/index';
import { MARKET_TIME_DEPENDENT_BUILTINS, VIEWPORT_DEPENDENT_BUILTINS } from '../transpiler/settings';
import { scanInputs } from './scanInputs';
import { buildInputProxy } from './inputProxy';
import { normalizeColorToRgbaHex } from '../namespaces/color/PineColor';
import { extractPineScriptVersion } from '../transpiler/pineToJS/version';
import { scanDeclaration } from './scanDeclaration';
import { propsForDeclaration } from './propsSchema';
import { buildPropProxy } from './propProxy';
import { resolveImports } from '../imports/resolveImports';
import type { IImportResolver } from '../imports/IImportResolver';
import type { IPineInput, IPineProp, PreparedScript } from './types';
import { SOURCE_POLICY_VERSION, type SourceMode } from '../security/SourceMode';
import type { ExecutionBudget } from '../security/ExecutionBudget';

/**
 * The single owner of every per-script artifact. Holds the source, lazily
 * transpiles + scans inputs on first `prepare()`, and caches the result so
 * the same Indicator instance can be passed to multiple `pine.run()` calls
 * without re-transpiling.
 *
 * Roles:
 *   - `source`            — the original Pine string or JS callback.
 *   - `input`             — live, title-keyed view of input values. Read or
 *                            mutate per key; the container itself is frozen.
 *   - `inputs`            — LEGACY title-keyed override map (constructor
 *                            arg). Kept for back-compat; merged into the
 *                            prepared inputs by `prepare()`.
 *   - `prepare(opts?)`    — idempotent: transpiles, scans inputs, runs
 *                            visible-range static analysis. Caches result.
 *   - `usesVisibleRange()`— derived from the cached prepare() result.
 *
 * For JS-function source the AST scan returns `[]`, so `input` is empty and
 * per-key writes throw "unknown title". The legacy `inputs` field still
 * works for that path.
 */
export class Indicator {
    public readonly source: Function | string;
    public inputs: Record<string, unknown>;
    // `.input` is installed via Object.defineProperty in the constructor (lazy
    // getter + replacement-throws setter). `declare` keeps the public type
    // visible to TS without re-emitting a field initializer that would shadow
    // the getter.
    declare public readonly input: Record<string, unknown>;

    // `.prop` mirrors `.input`: frozen container, name-keyed view of declaration
    // args. Filtered to mutable entries only — title/shorttitle are excluded.
    declare public readonly prop: Record<string, unknown>;

    // Lazy artifacts — populated on first prepare() call.
    private _preparedByMode = new Map<string, PreparedScript>();
    // Sources of the imported libraries, keyed by import path, and the resolver
    // they came from — set by resolveImports().
    private _libraries: Record<string, string> | null = null;
    private _librariesResolver: IImportResolver | null = null;
    private _inputMeta: IPineInput[] | null = null;
    private _inputValues: Record<string, unknown> = {};
    private _explicitOverrides = new Set<string>(); // canonical keys the user wrote via .input.X = ...
    private _inputProxy: Record<string, unknown> | null = null;
    private _inputMetaByKey = new Map<string, IPineInput>();

    // Prop machinery — same lazy pattern as inputs.
    private _propMeta: IPineProp[] | null = null;
    private _propValues: Record<string, unknown> = {};
    private _propProxy: Record<string, unknown> | null = null;
    private _declarationType: 'indicator' | 'strategy' | null = null;
    private _sourcePropArgs: Record<string, unknown> = {};
    private _explicitPropOverrides = new Set<string>(); // names the user wrote via .prop.X = ...

    constructor(source: Function | string, inputs: Record<string, unknown> = {}) {
        this.source = source;
        this.inputs = inputs;

        // `.input` is a frozen container. The Proxy itself is lazy — built on
        // first access so we don't pay the AST scan when callers never touch it.
        Object.defineProperty(this, 'input', {
            get: () => this._getInputProxy(),
            set: () => {
                throw new Error('[Indicator] .input cannot be replaced — mutate individual keys (e.g. ind.input["My Title"] = 20).');
            },
            enumerable: true,
            configurable: false,
        });

        // `.prop` mirrors `.input` — frozen container, lazy proxy.
        Object.defineProperty(this, 'prop', {
            get: () => this._getPropProxy(),
            set: () => {
                throw new Error('[Indicator] .prop cannot be replaced — mutate individual keys (e.g. ind.prop["initial_capital"] = 50000).');
            },
            enumerable: true,
            configurable: false,
        });
    }

    /**
     * Normalize ANY accepted run() argument into an Indicator. Raw functions
     * and strings get wrapped in a throwaway Indicator; existing Indicators
     * pass through. This is the single entry point used by PineTS's run /
     * stream / update so the rest of the engine only deals with Indicators.
     */
    public static from(arg: Indicator | Function | string): Indicator {
        if (arg instanceof Indicator) return arg;
        return new Indicator(arg);
    }

    /**
     * Idempotent transpile + scan + viewport detection. The result is cached
     * on the instance, so passing the same Indicator to multiple `pine.run()`
     * calls produces a single transpilation pass.
     *
     * Cache entries are separated by source trust mode and policy version.
     * A JavaScript artifact prepared in trusted mode must never be reused by
     * a later native-Pine run of this Indicator.
     */
    public prepare(opts: { debug?: boolean; ln?: boolean; sourceMode?: SourceMode } = {}): PreparedScript {
        const sourceMode = opts.sourceMode ?? 'nativePine';
        const cacheKey = `${SOURCE_POLICY_VERSION}:${sourceMode}:${!!opts.debug}:${!!opts.ln}`;
        const cached = this._preparedByMode.get(cacheKey);
        if (cached) return cached;

        const fn = transpile(this.source, {
            debug: !!opts.debug,
            ln: opts.ln,
            sourceMode,
            libraries: this._libraries ?? undefined,
        });

        const usesVisibleRange = detectViewportUsage(fn);
        const usesMarketTime = detectMarketTimeUsage(fn);
        const ltfSlices = (fn as any)._ltfSlices;

        const self = this;
        const prepared: PreparedScript = {
            fn,
            get inputs() {
                return self.getRuntimeInputs();
            },
            usesVisibleRange,
            usesMarketTime,
            ltfSlices,
        };
        this._preparedByMode.set(cacheKey, prepared);
        return prepared;
    }

    /**
     * Fetch the sources of the libraries the script imports (and theirs)
     * through `resolver`, for `prepare()` to link. `PineTS.run()` calls it with
     * the resolver set by `setImportResolver`. Run with another resolver, the
     * Indicator is transpiled again if that resolver serves other sources.
     * Throws when the script imports a library the resolver does not know.
     */
    public async resolveImports(resolver: IImportResolver | null, budget?: ExecutionBudget): Promise<void> {
        if (typeof this.source !== 'string') return;
        if (this._libraries && this._librariesResolver === resolver) {
            budget?.chargeWork(0);
            return;
        }
        const libraries = await resolveImports(this.source, resolver, budget);
        if (!sameSources(this._libraries ?? {}, libraries)) this._preparedByMode.clear();
        this._libraries = libraries;
        this._librariesResolver = resolver;
    }

    /** True iff the script references any built-in in `VIEWPORT_DEPENDENT_BUILTINS`. */
    public usesVisibleRange(sourceMode: SourceMode = 'nativePine'): boolean {
        return this.prepare({ sourceMode }).usesVisibleRange;
    }

    /**
     * Input override map used by the runtime (read by
     * `input.utils.resolveInput`). Composed at call time so live mutations
     * to `.input` between `pine.run()` calls are picked up automatically.
     *
     * Keys are mixed by design and resolved in this precedence by the runtime
     * (inputId → varId → title):
     *   1. Legacy constructor `inputs` map        — any key (title, varId, `in_N`)
     *   2. Explicit `.input[...]` writes          — forwarded under the input's
     *      id (`in_N`, exact) and under its canonical key when no other input
     *      answers to that name (back-compat for readers of this map).
     *
     * Defaults are NOT included — the runtime falls back to `defval` when no
     * override key matches.
     */
    public getRuntimeInputs(): Record<string, unknown> {
        const out: Record<string, unknown> = Object.assign(Object.create(null), this.inputs ?? {});
        if (this._inputMeta) {
            for (const key of this._explicitOverrides) {
                const value = this._inputValues[key];
                const meta = this._inputMetaByKey.get(key);
                if (meta) out[meta.id] = value;
                const shared = this._inputMeta.some((m) => m !== meta && (m.varId === key || m.title === key));
                if (!shared) out[key] = value;
            }
        }
        return out;
    }

    /**
     * AST-parsed input metadata. Lazy. Empty array for JS-function source.
     */
    public getInputsMeta(): IPineInput[] {
        this._ensureInputsScanned();
        return this._inputMeta!;
    }

    /**
     * Schema metadata for declaration props applicable to this script's type.
     * Includes non-mutable entries (`title`, `shorttitle`) for completeness —
     * UI builders can render them; writes to those keys via `.prop` still throw.
     */
    public getPropsMeta(): IPineProp[] {
        this._ensurePropsScanned();
        return this._propMeta!;
    }

    /**
     * Name-keyed map of user-overridden props for the runtime to merge on top
     * of the source-code's indicator()/strategy() call args. Only explicit
     * writes via `.prop` are included — source-code values flow through the
     * normal Pine call path.
     */
    public getRuntimePropOverrides(): Record<string, unknown> {
        const out: Record<string, unknown> = {};
        if (this._propMeta) {
            for (const name of this._explicitPropOverrides) {
                out[name] = this._propValues[name];
            }
        }
        return out;
    }

    /**
     * Detected declaration type, or null if the source code has neither call.
     * `.prop` falls back to the indicator schema in the null case.
     */
    public getDeclarationType(): 'indicator' | 'strategy' | null {
        this._ensurePropsScanned();
        return this._declarationType;
    }

    // ── internals ───────────────────────────────────────────────────────

    private _ensureInputsScanned(): void {
        if (this._inputMeta) return;
        this._inputMeta = scanInputs(this.source, this._libraries ?? undefined);
        // Present color-input defaults in one canonical form: an 8-digit
        // RGBA hex string (#RRGGBBAA). The scanner records them verbatim —
        // `#ff0000`, a `color.red` path, `rgb(...)`, etc. — so normalize
        // here, before the proxy seeds its default values, so getInputsMeta()
        // and `.input` reads agree. Runtime is unaffected (getRuntimeInputs()
        // only forwards explicit overrides, never these defaults).
        const pineVersion = typeof this.source === 'string' ? extractPineScriptVersion(this.source) : null;
        for (const m of this._inputMeta) {
            if (m.type === 'color' && m.defval !== undefined) {
                m.defval = normalizeColorToRgbaHex(m.defval, pineVersion);
            }
        }
        const built = buildInputProxy(this._inputMeta, (key) => this._explicitOverrides.add(key));
        this._inputValues = built.values;
        this._inputProxy = built.proxy;
        this._inputMetaByKey = built.metaByKey;
    }

    private _getInputProxy(): Record<string, unknown> {
        this._ensureInputsScanned();
        return this._inputProxy!;
    }

    private _ensurePropsScanned(): void {
        if (this._propMeta) return;
        const scanned = scanDeclaration(this.source);
        this._declarationType = scanned.type;
        this._sourcePropArgs = scanned.args;
        this._propMeta = propsForDeclaration(scanned.type);
        const built = buildPropProxy(
            this._propMeta,
            this._sourcePropArgs,
            (name) => this._explicitPropOverrides.add(name),
        );
        this._propValues = built.values;
        this._propProxy = built.proxy;
    }

    private _getPropProxy(): Record<string, unknown> {
        this._ensurePropsScanned();
        return this._propProxy!;
    }
}

function sameSources(a: Record<string, string>, b: Record<string, string>): boolean {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/**
 * Static analysis on the transpiled function body: regex-scan for any of the
 * documented host-bound built-ins (currently visible-range; extensible via
 * VIEWPORT_DEPENDENT_BUILTINS). Comments are stripped during pine2js so this
 * scan is comment-safe.
 *
 * This used to live as `_detectViewportUsage` on PineTS; it's now owned by
 * the Indicator since it's purely a property of the script.
 */
function detectViewportUsage(fn: Function): boolean {
    const body = fn.toString();
    return VIEWPORT_DEPENDENT_BUILTINS.some((name) => {
        const escaped = name.replace(/\./g, '\\.');
        return new RegExp(`\\b${escaped}\\b`).test(body);
    });
}

const MARKET_TIME_COMPILED_PATTERNS = MARKET_TIME_DEPENDENT_BUILTINS.map(
    (name) => new RegExp(`\\b${name.replace(/\./g, '\\.')}\\b`),
);
const marketTimeUsageCache = new WeakMap<Function, boolean>();

/**
 * Static analysis on a compiled PineTS or JS function body: true iff it
 * references a built-in that consumes host-provided market calendars.
 */
export function detectMarketTimeUsage(fn: Function): boolean {
    const cached = marketTimeUsageCache.get(fn);
    if (cached !== undefined) return cached;
    const body = fn.toString();
    const uses = MARKET_TIME_COMPILED_PATTERNS.some((pattern) => pattern.test(body));
    marketTimeUsageCache.set(fn, uses);
    return uses;
}
