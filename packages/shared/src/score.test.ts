import { describe, expect, it } from "vitest";
import { scoreGame } from "./score.js";
import { tid } from "./test-utils.js";

describe("scoreGame", () => {
  it("credits the empty-rack winner the sum of everyone else's losses", () => {
    const racks = {
      a: [],
      b: [tid({ color: "blue", num: 7 }), tid({ color: "red", num: 3 })], // 10
      c: [tid("joker")], // 30
    };
    const { winner, scores } = scoreGame(racks);
    expect(winner).toBe("a");
    expect(scores.a).toBe(40);
    expect(scores.b).toBe(-10);
    expect(scores.c).toBe(-30);
  });

  it("picks the lowest total as winner when no one emptied their rack", () => {
    const racks = {
      a: [tid({ color: "blue", num: 5 })],
      b: [tid({ color: "red", num: 1 })],
    };
    const { winner } = scoreGame(racks);
    expect(winner).toBe("b");
  });
});
