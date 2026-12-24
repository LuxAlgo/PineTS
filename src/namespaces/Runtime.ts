// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 LuxAlgo

import { Series } from '../Series';
import { Context } from '..';
import { PineRuntimeError } from '../errors/PineRuntimeError';

/**
 * Pine Script `runtime` namespace.
 *
 * `runtime.error(message)` halts script execution with a runtime error,
 * mirroring TradingView behavior. The thrown PineRuntimeError propagates
 * out of the run loop so consumers can catch it (see PineRuntimeError docs).
 */
export class Runtime {
    constructor(private context: Context) {}

    param(source: any, index: number = 0, _name?: string) {
        return Series.from(source).get(index);
    }

    error(message: any): void {
        // Chart-level validation guards (`if not timeframe.isintraday: runtime.error(...)`)
        // must not abort secondary `request.security()` / `request.security_lower_tf()`
        // contexts, mirroring TradingView (and matching Log.ts / alertEvents.ts / silentInSecondary.ts).
        if (this.context.isSecondaryContext) return;
        const msg = Series.from(message).get(0);
        throw new PineRuntimeError(typeof msg === 'string' ? msg : String(msg ?? ''), 'runtime.error');
    }
}
