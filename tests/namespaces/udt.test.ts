import { describe, it, expect } from 'vitest';
import { Core } from '../../src/namespaces/Core';
import { Series } from '../../src/Series';

function makeContext(pineVersion = 6) {
    return {
        pineVersion,
        idx: 0,
        _typeCache: undefined as Map<string, any> | undefined,
        _anonTypeCache: undefined as Map<string, any> | undefined,
    };
}

describe('Core.Type UDT cache and construction', () => {
    it('caches named UDT descriptors per context', () => {
        const ctx = makeContext();
        const core = new Core(ctx);
        const T = core.Type({ a: 'int', b: ['float', 1.5] }, 'MyType');
        const T2 = core.Type({ a: 'int', b: ['float', 2.5] }, 'MyType');
        expect(T2).toBe(T);
        expect(ctx._typeCache?.get('MyType')).toBe(T);
    });

    it('caches anonymous UDT descriptors keyed by field signatures', () => {
        const ctx = makeContext();
        const core = new Core(ctx);
        const T1 = core.Type({ x: 'int', y: ['string', 'a'] });
        const T2 = core.Type({ x: 'int', y: ['string', 'b'] });
        const T3 = core.Type({ x: 'int', y: 'string' });
        expect(T2).toBe(T1);
        expect(T3).not.toBe(T1);
        expect(ctx._anonTypeCache?.size).toBe(2);
    });

    it('updates dynamic defaults while reusing the same descriptor', () => {
        const ctx = makeContext();
        const core = new Core(ctx);
        const close = new Series([10, 20, 30]);
        const T0 = core.Type({ limit: ['float', close] }, 'Dyn');
        expect(T0._fieldDefaults.limit).toBe(close);

        // Re-declare the type with an updated series reference — same descriptor,
        // defaults updated in place.
        const next = new Series([1, 2, 3]);
        const T1 = core.Type({ limit: ['float', next] }, 'Dyn');
        expect(T1).toBe(T0);
        expect(T0._fieldDefaults.limit).toBe(next);
    });

    it('handles positional and named UDT.new calls without slicing args', () => {
        const ctx = makeContext();
        const core = new Core(ctx);
        const T = core.Type({ a: 'int', b: ['float', 0], c: ['string', ''] }, 'Mix');

        const positional = T.new(1, 2.5);
        expect(positional._fieldValues()).toEqual({ a: 1, b: 2.5, c: '' });

        const named = T.new({ b: 3.5, a: 7 });
        expect(named._fieldValues()).toEqual({ a: 7, b: 3.5, c: '' });

        const mixed = T.new(1, { c: 'x' });
        expect(mixed._fieldValues()).toEqual({ a: 1, b: 0, c: 'x' });

        // A trailing plain object that is not a named-args map should be treated positionally.
        const withObj = T.new(1, 2.5, { notAField: 'ignored' });
        expect(withObj._fieldValues()).toEqual({ a: 1, b: 2.5, c: { notAField: 'ignored' } });
    });

    it('applies v6 bool and string na rules via precomputed flags', () => {
        const ctx = makeContext(6);
        const core = new Core(ctx);
        const T = core.Type({ flag: 'bool', label: ['string', 'default'] }, 'NaRules');

        const inst = T.new();
        expect(inst._fieldValues()).toEqual({ flag: false, label: 'default' });

        const explicitNa = T.new(NaN, undefined);
        expect(explicitNa._fieldValues()).toEqual({ flag: false, label: '' });
    });
});
