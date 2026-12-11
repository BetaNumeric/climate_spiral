import { getDatasetByKey } from '../datasets.mjs';

export function listBrowserDatasets(page) {
  return page.locator('#datasetMenu > .dataset-option:not(.dataset-variant):not(.dataset-group-toggle), #datasetMenu [role="group"] .dataset-option')
    .evaluateAll(options => options.map(option => option.value));
}

export async function selectBrowserDataset(page, key) {
  const parent = getDatasetByKey(key).variantOf ?? key;
  const field = page.locator('#datasetSelect');
  if (parent === key || await field.inputValue() !== parent) await field.selectOption(parent, { force: true });
  if (parent !== key) {
    await page.locator(`[data-dataset-variants="${parent}"] input[value="${key}"]`).evaluate(input => input.click());
  }
}
