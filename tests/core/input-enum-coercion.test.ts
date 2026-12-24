import { describe, it, expect } from 'vitest';
import PineTS from '../../src/PineTS.class';
import { Indicator } from '../../src/Indicator/Indicator.class';
import { Provider } from '../../src/marketData/Provider.class';

describe('Indicator input namespace-prefixed enum option coercion', () => {
    const sDate = new Date('2019-01-01').getTime();
    const eDate = new Date('2019-01-05').getTime();

    it('accepts TradingView-qualified option overrides (line.style_dashed, size.small) when evaluated options are bare', async () => {
        const src = `//@version=6
indicator("Enum Override Test", overlay=true)
st = input.string(line.style_dotted, "Style", options=[line.style_dotted, line.style_solid, line.style_dashed])
sz = input.string(size.normal, "Size", options=[size.tiny, size.small, size.normal])
plot(st == line.style_dashed and sz == size.small ? 1 : 0, "matched")
`;
        const ind = new Indicator(src, { st: 'line.style_dashed', sz: 'size.small' });
        const pt = new PineTS(Provider.Mock, 'BTCUSDC', 'D', null, sDate, eDate);
        const res = await pt.run(ind);
        const pts = res.plots.matched.data;
        expect(pts[pts.length - 1].value).toBe(1);
    });

    it('still rejects genuinely invalid option values', async () => {
        const src = `//@version=6
indicator("Enum Reject Test", overlay=true)
st = input.string(line.style_dotted, "Style", options=[line.style_dotted, line.style_solid])
plot(close)
`;
        const ind = new Indicator(src, { st: 'line.style_bogus' });
        const pt = new PineTS(Provider.Mock, 'BTCUSDC', 'D', null, sDate, eDate);
        await expect(pt.run(ind)).rejects.toThrow(/is not one of/);
    });
});
