import { describe, it, expect } from 'vitest';
import { Context } from '../../src/Context.class';
import { Series } from '../../src/Series';

function makeContext(): Context {
    return new Context({
        marketData: [],
        source: [],
    });
}

describe('precomputed var shift lists', () => {
    it('bumps _varsVersion only when a new slot is registered lazily', () => {
        const ctx = makeContext();
        expect(ctx._varsVersion).toBe(0);

        // init creates a new var slot (transpiled code stores the returned Series)
        ctx.var['x'] = ctx.init(ctx.var['x'], 1);
        expect(ctx._varsVersion).toBe(1);

        // Re-init on the next bar reuses the existing Series -> no bump
        const s = ctx.var['x'] as Series;
        ctx.init(s, 2);
        expect(ctx._varsVersion).toBe(1);

        // initVar creates a new slot
        ctx.var['y'] = ctx.initVar(ctx.var['y'], 10);
        expect(ctx._varsVersion).toBe(2);

        // Reusing the var slot does not bump
        ctx.initVar(ctx.var['y'], 20);
        expect(ctx._varsVersion).toBe(2);
    });

    it('bumps _varsVersion when a new param slot is created', () => {
        const ctx = makeContext();
        expect(ctx._varsVersion).toBe(0);

        ctx.param(42, 0, 'p1');
        expect(ctx._varsVersion).toBe(1);

        // Reusing the same param slot does not bump
        ctx.param(43, 0, 'p1');
        expect(ctx._varsVersion).toBe(1);

        // A new param slot bumps
        ctx.param(44, 0, 'p2');
        expect(ctx._varsVersion).toBe(2);
    });

    it('creates lctx and bumps _varsVersion on first peekCtx access', () => {
        const ctx = makeContext();
        ctx.pushId('f');
        expect(ctx._varsVersion).toBe(0);

        const lctx = ctx.peekCtx();
        expect(lctx).not.toBe(ctx);
        expect(ctx.lctx.has('f')).toBe(true);
        expect(ctx._varsVersion).toBe(1);

        // Reusing the same lctx does not bump
        ctx.peekCtx();
        expect(ctx._varsVersion).toBe(1);

        ctx.popId();
    });

    it('shifts Series and legacy arrays across context and lctx', () => {
        const ctx = makeContext();
        ctx.idx = 0;

        // Global var Series
        const s = ctx.init(ctx.var['g'], 1);
        ctx.var['g'] = s;

        // Global legacy array
        const arr = [7];
        ctx.var['a'] = arr;

        // Local context var Series
        ctx.pushId('f');
        const lctx = ctx.peekCtx();
        const ls = ctx.init(lctx.var['lg'], 2);
        lctx.var['lg'] = ls;

        // Local context legacy array
        const larr = [8];
        lctx.var['la'] = larr;

        // Simulate the flat-list rebuild and shift that PineTS._executeIterations performs
        const ctxAny = ctx as any;
        ctxAny._varsVersion = 0;
        ctxAny._shiftCacheVer = -1;

        const contextVarNames = ['const', 'var', 'let', 'params'];
        const shiftSeries: Series[] = [];
        const shiftArrays: any[][] = [];
        const collect = (container: any) => {
            for (let b = 0; b < 4; b++) {
                const ctxVarName = contextVarNames[b];
                const bag = container[ctxVarName];
                if (!bag) continue;
                for (const key in bag) {
                    const item = bag[key];
                    if (item instanceof Series) shiftSeries.push(item);
                    else if (Array.isArray(item)) shiftArrays.push(item);
                }
            }
        };
        collect(ctx);
        for (const lctx of ctx.lctx.values()) collect(lctx);

        // Shift once
        for (let j = 0; j < shiftSeries.length; j++) {
            const item = shiftSeries[j];
            const d = item.data;
            let lookback = item.offset;
            if (!Number.isInteger(lookback)) lookback = Math.trunc(lookback);
            const realIndex = d.length - 1 - lookback;
            d.push(realIndex < 0 || realIndex >= d.length ? NaN : d[realIndex]);
        }
        for (let j = 0; j < shiftArrays.length; j++) {
            const a = shiftArrays[j];
            a.push(a[a.length - 1]);
        }

        expect(s.data).toEqual([1, 1]);
        expect(arr).toEqual([7, 7]);
        expect(ls.data).toEqual([2, 2]);
        expect(larr).toEqual([8, 8]);

        ctx.popId();
    });

    it('rebuilds flat shift list after _restoreVarState bumps _varsVersion', () => {
        const ctx = makeContext();
        ctx.idx = 0;

        // First bar registers one var
        const s = ctx.init(ctx.var['g'], 1);
        ctx.var['g'] = s;

        const ctxAny = ctx as any;
        ctxAny._varsVersion = 1;
        ctxAny._shiftCacheVer = 1;
        ctxAny._shiftSeries = [s];
        ctxAny._shiftArrays = [];

        // Simulate live-streaming rollback: new variables may appear, so version is bumped
        ctxAny._varsVersion = 2;

        // A new var appears after rollback
        const s2 = ctx.init(ctx.var['h'], 5);
        ctx.var['h'] = s2;

        // Rebuild flat list because version advanced
        const contextVarNames = ['const', 'var', 'let', 'params'];
        const shiftSeries: Series[] = [];
        const shiftArrays: any[][] = [];
        const collect = (container: any) => {
            for (let b = 0; b < 4; b++) {
                const ctxVarName = contextVarNames[b];
                const bag = container[ctxVarName];
                if (!bag) continue;
                for (const key in bag) {
                    const item = bag[key];
                    if (item instanceof Series) shiftSeries.push(item);
                    else if (Array.isArray(item)) shiftArrays.push(item);
                }
            }
        };
        if (ctxAny._shiftCacheVer !== ctxAny._varsVersion) {
            collect(ctx);
            ctxAny._shiftSeries = shiftSeries;
            ctxAny._shiftArrays = shiftArrays;
            ctxAny._shiftCacheVer = ctxAny._varsVersion;
        }

        expect(ctxAny._shiftSeries).toHaveLength(2);
        expect(ctxAny._shiftSeries).toContain(s);
        expect(ctxAny._shiftSeries).toContain(s2);
    });
});
