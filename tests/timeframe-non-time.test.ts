import { Timeframe } from '../src/namespaces/Timeframe';

describe('Timeframe non-time chart support (Tick / Volume / Renko)', () => {
    it('returns sub-minute 1s for timeframe.in_seconds() and timeframe.in_seconds(timeframe.period) on Tick charts', () => {
        const tf = new Timeframe({ timeframe: '1000T', pineVersion: 5 });
        expect(tf.period).toBe('1000T');
        expect(tf.isticks).toBe(true);
        expect(tf.isintraday).toBe(true);
        expect(tf.in_seconds()).toBe(1);
        expect(tf.in_seconds(tf.period)).toBe(1);
        expect(tf.in_seconds('5')).toBe(300);
        expect(tf.in_seconds(tf.period) < tf.in_seconds('1')).toBe(true);
    });

    it('returns sub-minute 1s on Volume and Renko charts without throwing', () => {
        const vol = new Timeframe({ timeframe: '1000V', pineVersion: 6 });
        expect(vol.isticks).toBe(false);
        expect(vol.in_seconds()).toBe(1);
        expect(vol.in_seconds(vol.period)).toBe(1);

        const renko = new Timeframe({ timeframe: '20/40T', pineVersion: 6 });
        expect(renko.in_seconds()).toBe(1);
        expect(renko.in_seconds(renko.period)).toBe(1);
    });

    it('still throws on genuinely invalid timeframe strings', () => {
        const tf = new Timeframe({ timeframe: '15', pineVersion: 5 });
        expect(() => tf.in_seconds('bogus')).toThrow(/Invalid value of the 'period' argument/);
    });
});
