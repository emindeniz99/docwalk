import { describe, expect, test } from "vitest";
import { rightToLeftLines } from "./direction";

/** Monaco is told which lines are read from the right, so this says which those are (decision 267). */
describe("the lines read from the right", () => {
  test("are those whose first letter is, whatever stands before it", () => {
    expect(
      rightToLeftLines([
        "اليوم USD",
        "- [ ] 12. מחיר",
        "Price: اليوم",
        "## ܫܠܡܐ",
        "123 — ...",
        "\u200F123",
        "",
      ]),
    ).toEqual([1, 2, 4, 6]);
  });

  test("leave out the lines of fenced and indented code, in quotes and lists too", () => {
    const lines = [
      "```",
      "اليوم",
      "```",
      "",
      "> ~~~",
      "> اليوم",
      "> ~~~",
      "",
      "    اليوم",
      "",
      "- item",
      "",
      "  ```",
      "  اليوم",
      "  ```",
      "اليوم",
    ];
    expect(rightToLeftLines(lines)).toEqual([16]);
  });
});
