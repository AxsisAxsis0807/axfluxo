import { test, expect } from "@playwright/test";
test("entry, device setup, incorrect input, reload, both tools and manual relock work without APIs", async ({
  page,
}) => {
  const remote: string[] = [];
  page.on("request", (r) => {
    if (/supabase|\/v1\/developer/.test(r.url())) remote.push(r.url());
  });
  await page.goto("./");
  await expect(
    page.getByRole("link", { name: "Developer Studio", exact: true }).first(),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Developer Studio", exact: true })
    .first()
    .click();
  await page
    .getByLabel("パスコード", { exact: true })
    .fill("test-only-passcode");
  await page
    .getByLabel("パスコードの確認", { exact: true })
    .fill("test-only-passcode");
  // Unlock deliberately performs a full navigation to the studio, including
  // when the URL is already the studio URL. A heading may become visible in
  // the old document while the gate's periodic storage check is still active.
  // Observe the actual main-frame navigation before further interactions.
  const unlockAndWait = async (name: string) => {
    await Promise.all([
      page.waitForEvent("framenavigated", {
        predicate: frame => frame === page.mainFrame(),
      }),
      page.getByRole("button", { name, exact: true }).click(),
    ]);
    await page.waitForLoadState("load");
    await expect(
      page.getByRole("heading", { name: "Developer Studio", exact: true }),
    ).toBeVisible();
  };
  await unlockAndWait("設定してロック解除");
  await page.getByRole("button", { name: "再ロック", exact: true }).click();
  await page.getByLabel("パスコード", { exact: true }).fill("incorrect");
  await page.getByRole("button", { name: "ロック解除", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "違います",
  );
  await page.getByLabel("入力を表示").check();
  await expect(page.getByLabel("パスコード", { exact: true })).toHaveAttribute(
    "type",
    "text",
  );
  await page
    .getByLabel("パスコード", { exact: true })
    .fill("test-only-passcode");
  await unlockAndWait("ロック解除");
  // A separate real reload must still preserve the unlocked session.
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Developer Studio", exact: true }),
  ).toBeVisible();
  for (const name of ["All Versions Video Maker", "FNF Showcase Maker"]) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(
      page.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("端末の素材", { exact: true })).toBeVisible();
    await page
      .getByRole("link", { name: "Developer Studioへ戻る", exact: true })
      .click();
  }
  await page.evaluate(() =>
    sessionStorage.setItem(
      "axfluxo.developer.local-unlock.v1",
      String(Date.now() - 1),
    ),
  );
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Developer Studio 簡易ロック" }),
  ).toBeVisible();
  expect(remote).toEqual([]);
});
