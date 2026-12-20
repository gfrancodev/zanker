import path from 'node:path';
import {PLUGIN_ROOT, readJsonFile} from './common.mjs';
import {rankByScore, scoreTerms} from './search-score.mjs';

/**
 * Seed ideas for a component that should not read as generated, the sources
 * worth researching for it, and ready-made web search queries.
 *
 * The catalog is a starting point, never the answer: the research skill searches
 * the web for live examples, captures the chosen ones and rebuilds them.
 */

const CATALOG_PATH = path.join(PLUGIN_ROOT, 'references', 'pattern-ideas.json');

function loadCatalog() {
  return readJsonFile(CATALOG_PATH);
}

function sourcesFor(catalog, component) {
  const wanted = new Set([component.name, ...component.terms]);
  const relevant = catalog.sources.filter((source) => source.best_for.some((topic) => wanted.has(topic) || component.name.includes(topic)));
  return (relevant.length ? relevant : catalog.sources.slice(0, 5)).slice(0, 8);
}

function webQueriesFor(component, sources) {
  const term = component.name.replace(/-/g, ' ');
  return [
    `${term} interaction design examples 2026`,
    `${term} animation codrops`,
    `${term} awwwards site of the day`,
    `creative ${term} css only`,
    ...sources.slice(0, 3).map((source) => `site:${new URL(source.url).hostname} ${term}`),
  ];
}

/**
 * @param {string} query Component or effect to research, in any language the catalog terms cover.
 * @param {number} [limit] How many components to return.
 * @returns {{results: object[], allComponents: string[]}}
 */
export function searchPatterns(query, limit = 2) {
  const catalog = loadCatalog();
  const matches = rankByScore(catalog.components, (component) => scoreTerms(query, [component.name, ...component.terms]), limit);
  return {
    results: matches.map((component) => {
      const sources = sourcesFor(catalog, component);
      return {component: component.name, ideas: component.ideas, sources, webQueries: webQueriesFor(component, sources)};
    }),
    allComponents: catalog.components.map((component) => component.name),
  };
}
