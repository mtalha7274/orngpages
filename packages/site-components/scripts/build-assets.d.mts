export declare const CSS_TARGETS: Record<string, number>;
export declare function buildSiteCss(): string;
export declare function generatedCssModule(css: string, storeCss?: string): string;
export declare function buildStoreCss(): string;
export declare function buildRuntimeScript(entry?: 'main' | 'clone-main'): Promise<string>;
export declare function generatedRuntimeModule(script: string, cloneScript: string): string;
export declare function writeGeneratedAssets(): Promise<void>;
export declare function writeDistCss(): Promise<void>;
