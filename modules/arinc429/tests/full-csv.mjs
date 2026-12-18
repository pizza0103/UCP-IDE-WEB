// The full NASA ARINC 429 CSV (>100 MB) is not in git. Tests that compare against it are skipped, with this reason, in a fresh clone.
import {existsSync} from 'node:fs';
export const needsFullCsv=existsSync(new URL('../data/NASA_ARINC429_FULL_ICD_ENRICHED.csv',import.meta.url))?false:'needs modules/arinc429/data/NASA_ARINC429_FULL_ICD_ENRICHED.csv (not in git, >100 MB): run node modules/arinc429/scripts/rebuild-full-csv.mjs';
