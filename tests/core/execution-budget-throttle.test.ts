import { describe, it, expect, vi } from 'vitest';
import { ExecutionBudget } from '../../src/security/ExecutionBudget';

describe('ExecutionBudget throttling and aborted caching', () => {
    it('caches aborted state and throws immediately on subsequent calls', () => {
        const controller = new AbortController();
        const budget = new ExecutionBudget(10_000, {
            maxWorkUnits: 100,
            maxMemoryBytes: 1024,
            signal: controller.signal,
        });

        controller.abort();

        // First call after abort should throw
        expect(() => budget.enterFunctionCall()).toThrow('Script execution was cancelled.');

        // Subsequent calls should also throw without needing a fresh signal check
        expect(() => budget.enterFunctionCall()).toThrow('Script execution was cancelled.');
        expect(() => budget.chargeWork(1)).toThrow('Script execution was cancelled.');
        expect(() => budget.chargeMemory(1)).toThrow('Script execution was cancelled.');
    });

    it('setAbortSignal with a fresh signal resets the cached aborted state', () => {
        const oldController = new AbortController();
        const budget = new ExecutionBudget(10_000, {
            maxWorkUnits: 100,
            maxMemoryBytes: 1024,
            signal: oldController.signal,
        });

        oldController.abort();
        expect(() => budget.enterFunctionCall()).toThrow('Script execution was cancelled.');

        const freshController = new AbortController();
        budget.setAbortSignal(freshController.signal);

        // Should not throw anymore with the fresh non-aborted signal
        expect(() => budget.enterFunctionCall()).not.toThrow();
        expect(() => budget.chargeWork(1)).not.toThrow();
        expect(() => budget.chargeMemory(1)).not.toThrow();

        // Aborting the fresh signal should restore the cancelled state
        freshController.abort();
        expect(() => budget.chargeWork(1)).toThrow('Script execution was cancelled.');
    });

    it('checks Date.now() deadline on the first chargeWork call', () => {
        vi.useFakeTimers();
        const now = Date.now();
        const budget = new ExecutionBudget(10_000, {
            deadline: now + 5_000,
            maxWorkUnits: 1_000_000,
            maxMemoryBytes: 1024 * 1024,
        });

        // Advance time past the deadline before any calls
        vi.advanceTimersByTime(20_000);

        // The first call (counter index 0) always performs the deadline check
        expect(() => budget.chargeWork(1)).toThrow('Script execution deadline exceeded.');

        vi.useRealTimers();
    });

    it('does not re-check the deadline in chargeWork until the 257th call', () => {
        vi.useFakeTimers();
        const now = Date.now();
        const budget = new ExecutionBudget(10_000, {
            deadline: now + 5_000,
            maxWorkUnits: 1_000_000,
            maxMemoryBytes: 1024 * 1024,
        });

        // First call performs the check while the deadline is still in the future
        budget.chargeWork(1);

        // Now push time past the deadline; the throttled counter should skip
        // the Date.now() check for the next 255 calls (indices 1..255)
        vi.advanceTimersByTime(20_000);

        for (let i = 0; i < 255; i++) {
            budget.chargeWork(1);
        }

        // Index 256 (the 257th call) triggers the check again
        expect(() => budget.chargeWork(1)).toThrow('Script execution deadline exceeded.');

        vi.useRealTimers();
    });

    it('throttles interruption checks in chargeMemory every 256 calls', () => {
        vi.useFakeTimers();
        const now = Date.now();
        const budget = new ExecutionBudget(10_000, {
            deadline: now + 5_000,
            maxWorkUnits: 1_000_000,
            maxMemoryBytes: 1024 * 1024,
        });

        // First memory charge performs the deadline check (still in the future)
        budget.chargeMemory(1);

        vi.advanceTimersByTime(20_000);

        // Next 255 memory charges should not trigger the deadline check
        for (let i = 0; i < 255; i++) {
            budget.chargeMemory(1);
        }

        expect(() => budget.chargeMemory(1)).toThrow('Script execution deadline exceeded.');

        vi.useRealTimers();
    });

    it('throttles interruption checks in enterFunctionCall every 256 calls', () => {
        vi.useFakeTimers();
        const now = Date.now();
        const budget = new ExecutionBudget(10_000, {
            deadline: now + 5_000,
            maxWorkUnits: 1_000_000,
            maxMemoryBytes: 1024 * 1024,
        });

        // First function entry performs the deadline check (still in the future)
        budget.enterFunctionCall();
        budget.leaveFunctionCall();

        vi.advanceTimersByTime(20_000);

        // Next 255 function entries should not trigger the deadline check
        for (let i = 0; i < 255; i++) {
            budget.enterFunctionCall();
            budget.leaveFunctionCall();
        }

        expect(() => budget.enterFunctionCall()).toThrow('Script execution deadline exceeded.');

        vi.useRealTimers();
    });

    it('still enforces maxWorkUnits limit before throttled deadline check', () => {
        vi.useFakeTimers();
        const now = Date.now();
        const budget = new ExecutionBudget(10_000, {
            deadline: now + 5_000,
            maxWorkUnits: 100,
            maxMemoryBytes: 1024 * 1024,
        });

        // Deadline is still in the future; 100 allowed calls, throws on the 101st
        expect(() => {
            for (let i = 0; i < 101; i++) {
                budget.chargeWork(1);
            }
        }).toThrow('Script execution budget exceeded: work units.');

        vi.useRealTimers();
    });

    it('still enforces maxMemoryBytes limit before throttled deadline check', () => {
        vi.useFakeTimers();
        const now = Date.now();
        const budget = new ExecutionBudget(10_000, {
            deadline: now + 5_000,
            maxWorkUnits: 1_000_000,
            maxMemoryBytes: 1024,
        });

        // Deadline is still in the future; 1024 allowed bytes, throws on the 1025th
        expect(() => {
            for (let i = 0; i < 1025; i++) {
                budget.chargeMemory(1);
            }
        }).toThrow('Script execution budget exceeded: memory bytes.');

        vi.useRealTimers();
    });

    it('enforces loop iteration limit with a small explicit limit', () => {
        const budget = new ExecutionBudget(10, {
            maxWorkUnits: 100,
            maxMemoryBytes: 1024,
        });

        for (let i = 0; i < 10; i++) {
            budget.chargeLoopIteration();
        }

        expect(() => budget.chargeLoopIteration())
            .toThrow('Script execution budget exceeded: loop iterations.');
    });
});
