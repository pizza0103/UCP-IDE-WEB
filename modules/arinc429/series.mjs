// ARINC 429: reads one parameter over time from the dataset for charts.
import { createSeriesReader } from './src/dataset-core.mjs';
import { index, icd, linesFrom } from './dataset.mjs';
export const readParameterSeries = createSeriesReader(index, icd, linesFrom);
