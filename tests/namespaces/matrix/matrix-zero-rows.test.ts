import { describe, expect, it } from 'vitest';
import { PineTS } from '../../../src/PineTS.class';
import { Provider } from '@pinets/marketData/Provider.class';

// Runs `body` on the last bar and returns the final value of each named plot.
async function run(body: string, names: string[]) {
    const pineTS = new PineTS(Provider.Mock, 'BTCUSDC', 'W', null, new Date('2019-06-01').getTime(), new Date('2019-07-01').getTime());
    const { plots } = await pineTS.run(`//@version=6\nindicator("matrix without rows")\n${body}`);
    return names.map((name) => plots[name].data.at(-1).value);
}

describe('matrix without rows keeps its column count', () => {
    it('add_row() without values appends a row of na with the declared width', async () => {
        const values = await run(
            `m = matrix.new<float>(0, 13)
plot(matrix.columns(m), "before")
m.add_row()
plot(matrix.rows(m), "rows")
plot(matrix.columns(m), "cols")
plot(na(matrix.get(m, 0, 12)) ? 1 : 0, "na")
matrix.set(m, 0, 12, 7.0)
plot(matrix.get(m, 0, 12), "set")`,
            ['before', 'rows', 'cols', 'na', 'set']
        );
        expect(values).toEqual([13, 1, 13, 1, 7]);
    });

    it('add_row() still works after the last row was removed', async () => {
        const values = await run(
            `m = matrix.new<float>(1, 4, 0.0)
m.remove_row(0)
plot(matrix.columns(m), "before")
m.add_row()
plot(matrix.rows(m), "rows")
plot(matrix.columns(m), "cols")`,
            ['before', 'rows', 'cols']
        );
        expect(values).toEqual([4, 1, 4]);
    });

    it('copy, submatrix and reshape carry the column count', async () => {
        const values = await run(
            `m = matrix.new<float>(0, 5)
c = matrix.copy(m)
c.add_row()
plot(matrix.columns(c), "copy")
plot(matrix.rows(m), "source")
s = matrix.submatrix(m, 0, 0, 1, 4)
s.add_row()
plot(matrix.columns(s), "sub")
matrix.reshape(m, 0, 2)
m.add_row()
plot(matrix.columns(m), "reshape")`,
            ['copy', 'source', 'sub', 'reshape']
        );
        expect(values).toEqual([5, 0, 3, 2]);
    });

    it('a matrix with no rows and no columns takes its width from the first row added', async () => {
        const values = await run(
            `m = matrix.new<float>()
m.add_row(0, array.from(1.0, 2.0, 3.0))
plot(matrix.columns(m), "cols")
plot(matrix.get(m, 0, 2), "last")`,
            ['cols', 'last']
        );
        expect(values).toEqual([3, 3]);
    });
});
