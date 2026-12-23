// SPDX-License-Identifier: AGPL-3.0-only

import { PineArrayObject, PineArrayType } from '../PineArrayObject';
import { inferArrayType, inferValueType } from '../utils';
import { Context } from '../../../Context.class';
import { assertElementCount } from '../../limits';

export function new_fn(context: Context) {
    return <T>(size?: number, initial_value?: T): PineArrayObject => {
        const safeSize = (typeof size === 'number' && size > 0 && !isNaN(size)) ? Math.floor(size) : 0;
        assertElementCount(safeSize, 'array.new');
        // When no initial_value is provided, create an untyped (any) array.
        // The generic type parameter (e.g. <supertrend>, <chart.point>) is lost during
        // transpilation, so we can't infer the element type — 'any' accepts all values.
        // Pine Script fills with na when size > 0 and no initial_value is given.
        const isNaInit =
            initial_value === undefined ||
            initial_value === null ||
            (typeof initial_value === 'number' && Number.isNaN(initial_value));
        if (isNaInit) {
            const arr = safeSize ? Array(safeSize).fill(initial_value === undefined ? NaN : initial_value) : [];
            return new PineArrayObject(arr, PineArrayType.any, context);
        }
        return new PineArrayObject(
            Array(safeSize).fill(typeof initial_value === 'number' ? context.precision(initial_value) : initial_value),
            inferValueType(initial_value),
            context
        );
    };
}
