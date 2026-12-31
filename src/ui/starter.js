/** The 25 starter films of the original prototype, added only on request. */
import { transformLegacyFilm } from '../data/legacyMigration.js';

const FILMS = [["Aftersun",2022],["Hachi: A Dog's Tale",2009],["The Eagle",2011],["The Invitation",2015],["Moneyball",2011],["The Guilty",2018],["The Outfit",2022],["The Last Duel",2021],["The Intouchables",2011],["Ford v Ferrari",2019],["One Battle After Another",2025],["Project Hail Mary",2026],["Digger",2026],["Oppenheimer",2023],["Ballerina",2025],["Superman",2025],["Clayface",2026],["The Hunt",2012],["The Banshees of Inisherin",2022],["Everything Everywhere All at Once",2022],["The French Dispatch",2021],["Da 5 Bloods",2020],["The Long Walk",2025],["Train Dreams",2025],["The Pale Blue Eye",2022]];
// Public titles and years only. These files may be hosted: never put personal status or notes here.
// Same stable ids as a migrated prototype library, so restoring a backup matches these records.
export const starterRecords = () => FILMS.map(([title, year], index) => {
  const record = transformLegacyFilm({ title, year, watched: false, favorite: false, notes: '', rating: 0 }, index);
  record.metadataSource = null;
  record._legacy = {};
  return record;
});
