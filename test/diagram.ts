import { expect, type Page } from '@playwright/test';

export async function selectFlow(page: Page, id: string) {
  const flow = page.locator(`.djs-connection[data-element-id="${id}"]`);
  await flow.locator('.djs-hit').first().dispatchEvent('click', { button: 0, bubbles: true });
  await expect(flow).toHaveClass(/selected/);
}
