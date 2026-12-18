// SPDX-License-Identifier: AGPL-3.0-only

import { Series } from '../../../Series';
import { nonNaWindow } from '../utils/nonNaWindow';

export function lowest(context: any) {
    return (source: any, _length: any, _callId?: string) => {
        // if the _length is of type string, this is probably the _callId
        // ==> this is a weak approach to determine syntaxes : ta.lowest(length) vs ta.lowest(source, length)
        if (typeof _length === 'string' && _callId === undefined) {
            _callId = _length;
            _length = source;
            source = context.data.low;
        }

        const length = Series.valueOf(_length);
        const series = Series.from(source);

        // As on TradingView (since 2026-10-09): the last `length` non-na values, the calls' values in a
        // local block (an na value is skipped, as by ta.sma); `length` may change from call to call.
        // A value from bar_index `length - 1` on, even with fewer non-na values (as ta.highest).
        const win = nonNaWindow(context, _callId || `lowest_${length}`, series, length, 'extremes', undefined, 'bars');
        return win ? context.precision(win.min()) : NaN;
    };
}
