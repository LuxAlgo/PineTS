// SPDX-License-Identifier: AGPL-3.0-only

import { PineMatrixObject } from '../PineMatrixObject';
import { Context } from '../../../Context.class';
import { matrixColumns } from '../capacity';

export function columns(context: Context) {
    return (id: PineMatrixObject) => {
        return matrixColumns(id);
    };
}

