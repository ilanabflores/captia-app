import { censoMadrid } from "./censo-madrid";
import { empresasMadrid } from "./empresas-madrid";
import { enriquecerCenso } from "./enriquecer-censo";
import { perfilesRedes } from "./perfiles-redes";
import type { Actor } from "./tipos";
import { webCrawler } from "./web-crawler";
import { webMap } from "./web-map";
import { webScraper } from "./web-scraper";

export const ACTORS: Record<string, Actor> = Object.fromEntries(
  [webScraper, webCrawler, webMap, empresasMadrid, censoMadrid, enriquecerCenso, perfilesRedes].map((a) => [a.slug, a])
);
export type { Actor, Campo, Contexto } from "./tipos";
