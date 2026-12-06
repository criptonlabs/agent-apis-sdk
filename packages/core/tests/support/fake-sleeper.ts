import type { Sleeper } from "../../src/application/ports.js";
import type { FakeClock } from "./fake-clock.js";

/** Sleeper over a `FakeClock`: `sleep(ms)` advances the clock by `ms` and resolves at once. */
export class FakeSleeper implements Sleeper {
  constructor(private readonly clock: FakeClock) {}

  async sleep(ms: number): Promise<void> {
    this.clock.advance(ms);
  }
}
