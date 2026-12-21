import { describe, expect, it } from "vite-plus/test";
import { createRenderScheduler } from "./renderScheduler.ts";

describe("createRenderScheduler", () => {
  it("never schedules more than one pending rAF even when onFrame re-entrantly calls request()", () => {
    const queue = new Map<number, () => void>();
    let nextId = 1;
    let totalScheduled = 0;
    let maxConcurrent = 0;
    let frameCount = 0;

    const scheduler = createRenderScheduler({
      schedule(cb) {
        const id = nextId++;
        queue.set(id, cb);
        totalScheduled += 1;
        if (queue.size > maxConcurrent) {
          maxConcurrent = queue.size;
        }
        return id;
      },
      cancel(id) {
        queue.delete(id);
      },
      onFrame() {
        frameCount += 1;
        // Simulate OrbitControls synchronously firing "change" -> request(4) inside controls.update().
        scheduler.request(4);
        return true;
      },
    });

    scheduler.setInteracting(true);

    for (let i = 0; i < 60; i++) {
      const pending = [...queue.entries()];
      expect(pending).toHaveLength(1);
      queue.clear();
      for (const [, cb] of pending) {
        cb();
      }
    }

    expect(maxConcurrent).toBe(1);
    expect(frameCount).toBe(60);
    // 1 initial + 60 reschedules (never exponential!)
    expect(totalScheduled).toBe(61);

    scheduler.dispose();
    expect(queue.size).toBe(0);
  });

  it("stops scheduling once interaction ends and settle frames drain", () => {
    const queue = new Map<number, () => void>();
    let nextId = 1;
    let moving = true;

    const scheduler = createRenderScheduler({
      schedule(cb) {
        const id = nextId++;
        queue.set(id, cb);
        return id;
      },
      cancel(id) {
        queue.delete(id);
      },
      onFrame() {
        return moving;
      },
    });

    scheduler.setInteracting(true);
    for (let i = 0; i < 5; i++) {
      const [, cb] = [...queue.entries()][0]!;
      queue.clear();
      cb();
    }

    moving = false;
    scheduler.setInteracting(false);

    let drained = 0;
    while (queue.size > 0 && drained < 50) {
      expect(queue.size).toBe(1);
      const [, cb] = [...queue.entries()][0]!;
      queue.clear();
      cb();
      drained += 1;
    }

    expect(queue.size).toBe(0);
    expect(drained).toBeGreaterThan(0);
    expect(drained).toBeLessThan(20);
  });
});
