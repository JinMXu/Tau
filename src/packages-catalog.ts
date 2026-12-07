export interface CatalogPackage {
	name: string;
	description: string;
	author: string;
	downloads: number;
	types: string[];
}

let catalogPromise: Promise<CatalogPackage[]> | null = null;

/** Lazily load the npm packages catalog so the 27 KB JSON stays out of the main bundle. */
export function loadPackagesCatalog(): Promise<CatalogPackage[]> {
	if (!catalogPromise) {
		catalogPromise = import("./packages-catalog.json").then(
			(mod) => mod.default as CatalogPackage[],
		);
	}
	return catalogPromise;
}

export function formatDownloads(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
	if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
	return String(n);
}
