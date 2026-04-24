export type CacheStatsSnapshot = {
  hits: number;
  misses: number;
  total: number;
  ratio: number; // 0..1
};

export class CacheStats {
  private hits = 0;
  private misses = 0;

  recordHit(): void {
    this.hits++;
  }

  recordMiss(): void {
    this.misses++;
  }

  snapshot(): CacheStatsSnapshot {
    const total = this.hits + this.misses;
    const ratio = total === 0 ? 0 : this.hits / total;
    return { hits: this.hits, misses: this.misses, total, ratio };
  }
}
