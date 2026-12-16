// Browser tests run in disposable profiles with the default ~/.bashrc.
export async function quitStartupPi(page) {
  const grid = page.locator(".term-grid");
  await grid.filter({ hasText: "v1.10.0" }).waitFor({ timeout: 180000 });
  await page.keyboard.type("/quit", { delay: 100 });
  await grid.filter({ hasText: "/quit" }).waitFor();
  await page.keyboard.press("Enter");
  await grid.filter({ hasText: /\/workspace \$\s*$/ }).waitFor();
}
