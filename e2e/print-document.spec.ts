import { expect, test } from "@playwright/test";
import { docLink, ready } from "./helpers";

/** The browser's own Print, Ctrl+P, in the document view (decision 235). */

const DOC = `# Long read\n\n${Array.from({ length: 12 }, (_, i) => `## Part ${i + 1}\n\n${"Some words to fill the page. ".repeat(30)}\n`).join("\n")}\n~~~js\nconst s = "${"long ".repeat(60)}";\n~~~\n\nThe last line.\n`;

test("the whole document prints, without the app around it, in dark ink", async ({ page }) => {
  // It printed the window: one page, cut off where the screen ended, pale in the dark theme.
  await page.emulateMedia({ colorScheme: "dark" });
  await ready(page, docLink(DOC));
  await page.getByRole("radio", { name: "Document" }).click();
  const last = page.locator(".docwalk-document").getByText("The last line.");
  await expect(last).not.toBeInViewport();

  await page.emulateMedia({ colorScheme: "dark", media: "print" });
  for (const part of [".docwalk-toolbar", ".docwalk-sidebar", ".docwalk-statusbar"])
    await expect(page.locator(part)).toBeHidden();
  // Nothing between the page and the text cuts it off: the sheet is as tall as the document.
  const { cut, tall } = await last.evaluate((el) => {
    const cutting: string[] = [];
    for (let box = el.parentElement; box; box = box.parentElement)
      if (box.scrollHeight > box.clientHeight + 1 && getComputedStyle(box).overflowY !== "visible")
        cutting.push(box.className || box.localName);
    return { cut: cutting, tall: document.documentElement.scrollHeight };
  });
  expect(cut).toEqual([]);
  expect(tall).toBeGreaterThan(2000);
  const code = page.locator(".docwalk-document pre");
  expect(await code.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  const ink = await last.evaluate((el) => getComputedStyle(el).color);
  const [r, g, b] = ink.match(/\d+/g)!.map(Number);
  expect(Math.max(r!, g!, b!), ink).toBeLessThan(90);
});
