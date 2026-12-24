// SPDX-License-Identifier: AGPL-3.0-only

export function findSecContextIdx(
    myOpenTime: number,
    myCloseTime: number,
    openTime: number[],
    closeTime: number[],
    lookahead: boolean = false,
    isRealtime: boolean = false
): number {
    // A chart bar can fall entirely between sessions. Use the last published HTF bar
    // even when no HTF session contains the chart bar's open.
    const useOpen = lookahead || isRealtime;
    const times = useOpen ? openTime : closeTime;
    const cutoff = useOpen ? myOpenTime : myCloseTime;

    // Find the first timestamp after the cutoff. Its predecessor is the latest
    // available bar, or -1 before the first publication.
    let left = 0;
    let right = times.length;
    while (left < right) {
        const mid = left + Math.floor((right - left) / 2);
        if (times[mid] <= cutoff) left = mid + 1;
        else right = mid;
    }
    return left - 1;
}
