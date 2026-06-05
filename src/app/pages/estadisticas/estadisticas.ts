import { Component, OnInit, AfterViewInit, Input, inject, ChangeDetectorRef } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { Header } from '../../components/header/header';
import { JiraService, JiraConfig, JiraIssue } from '../../services/jira.service';

interface StatItem {
  name: string;
  count: number;
  pct: number;
  color?: string;
}

interface SavedView {
  name: string;
  jql: string;
}

@Component({
  selector: 'app-estadisticas',
  standalone: true,
  imports: [FormsModule, Header, DatePipe],
  templateUrl: './estadisticas.html',
  styleUrl: './estadisticas.scss'
})
export class EstadisticasComponent implements OnInit, AfterViewInit {
  @Input() embedded = false;
  private jiraService = inject(JiraService);
  private cdr = inject(ChangeDetectorRef);

  config: JiraConfig = {
    jiraUrl: '',
    email: '',
    token: '',
    project: 'SN3',
    jql: `project = SN3 AND status IN (Asignado, "Derivado a Desarrollo (en curso)", "Derivado a Desarrollo (pendiente)", "En análisis", Devuelto, "Pendiente Asignar", Escalated, "Próximo a liberar", Resuelto) ORDER BY created DESC`
  };

  savedViews: SavedView[] = [];
  newViewName = '';
  newViewJql = '';
  showSaveInput = false;
  showManager = false;
  editingView: SavedView | null = null;
  activeViewNames = new Set<string>();

  // Date filters
  dateField: 'created' | 'updated' | 'devuelto' = 'created';
  dateFrom = '';
  dateTo = '';

  // Cache
  cacheTimestamp: Date | null = null;
  cachejql = '';
  cacheCount = 0;

  loading = false;
  loadedCount = 0;
  allTickets: JiraIssue[] = [];
  error = '';
  updatedAt: Date | null = null;
  configCollapsed = false;

  private readonly STATUS_ORDER = [
    'Pendiente Asignar',
    'Asignado',
    'En análisis',
    'Escalated',
    'Derivado a Desarrollo (pendiente)',
    'Derivado a Desarrollo (en curso)',
    'Próximo a liberar',
    'Resuelto',
    'Devuelto',
    'Cerrada',
  ];

  private readonly PRIORITY_ORDER = [
    'Supone un impedimento', 'Crítica', 'Importante', 'Poco importante', 'Trivial', 'TBD'
  ];

  private readonly PRIORITY_COLORS: Record<string, string> = {
    'Supone un impedimento': '#7b1fa2',
    'Crítica':               '#c62828',
    'Importante':            '#ef6c00',
    'Poco importante':       '#1565c0',
    'Trivial':               '#757575',
    'TBD':                   '#bdbdbd',
  };

  private readonly VIEWS_KEY  = 'gta-stats-views';
  private readonly CACHE_KEY  = 'gta-stats-cache';

  private loadViews(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      this.savedViews = JSON.parse(localStorage.getItem(this.VIEWS_KEY) || '[]');
    } catch { this.savedViews = []; }
  }

  private persistViews(): void {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(this.VIEWS_KEY, JSON.stringify(this.savedViews));
  }

  // --- Caché ---
  private saveCache(jql: string): void {
    if (typeof localStorage === 'undefined') return;
    const trimmed = this.allTickets.map(t => ({
      key: t.key,
      fields: {
        summary: t.fields.summary,
        status: { name: t.fields.status?.name || '' },
        priority: { name: t.fields.priority?.name || '' },
        issuetype: { name: t.fields.issuetype?.name || '' },
        assignee: t.fields.assignee ? { displayName: t.fields.assignee.displayName } : null,
        created: t.fields.created,
        updated: t.fields.updated,
      }
    }));
    localStorage.setItem(this.CACHE_KEY, JSON.stringify({ jql, savedAt: new Date().toISOString(), tickets: trimmed }));
  }

  private loadCache(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(this.CACHE_KEY);
      if (!raw) return;
      const cache = JSON.parse(raw);
      this.allTickets = cache.tickets || [];
      this.loadedCount = this.allTickets.length;
      this.cacheTimestamp = new Date(cache.savedAt);
      this.cachejql = cache.jql || '';
      this.cacheCount = this.allTickets.length;
      this.cdr.detectChanges();
    } catch {}
  }

  // --- Filtro de fechas ---
  private buildEffectiveJql(): string {
    let jql = this.config.jql || '';
    if (!this.dateFrom && !this.dateTo) return jql;
    const from = this.dateFrom ? `"${this.dateFrom}"` : '';
    const to   = this.dateTo   ? `"${this.dateTo}"`   : '';
    if (this.dateField === 'devuelto') {
      const parts = [from, to].filter(Boolean).join(', ');
      return `${jql} AND status CHANGED TO "Devuelto" DURING (${parts})`;
    }
    if (from) jql += ` AND ${this.dateField} >= ${from}`;
    if (to)   jql += ` AND ${this.dateField} <= ${to}`;
    return jql;
  }

  clearDates(): void {
    this.dateFrom = '';
    this.dateTo = '';
  }

  openNewFilter(): void {
    this.showSaveInput = true;
    this.showManager = true;
    this.newViewName = '';
    this.newViewJql = this.config.jql || '';
  }

  saveView(): void {
    const name = this.newViewName.trim();
    const jql  = this.newViewJql.trim();
    if (!name || !jql) return;
    const existing = this.savedViews.findIndex(v => v.name === name);
    if (existing >= 0) {
      this.savedViews[existing].jql = jql;
    } else {
      this.savedViews = [...this.savedViews, { name, jql }];
    }
    this.persistViews();
    this.newViewName = '';
    this.newViewJql = '';
    this.showSaveInput = false;
    this.cdr.detectChanges();
  }

  startEdit(view: SavedView): void {
    this.editingView = { ...view };
  }

  saveEditView(): void {
    if (!this.editingView) return;
    const idx = this.savedViews.findIndex(v => v.name === this.editingView!.name);
    if (idx < 0) {
      // nombre cambió — buscar por JQL original
      const byJql = this.savedViews.findIndex(v => v.jql === this.editingView!.jql);
      if (byJql >= 0) this.savedViews[byJql] = { ...this.editingView };
    } else {
      this.savedViews[idx] = { ...this.editingView };
    }
    this.persistViews();
    this.editingView = null;
    this.cdr.detectChanges();
  }

  toggleView(view: SavedView): void {
    if (this.activeViewNames.has(view.name)) {
      this.activeViewNames.delete(view.name);
    } else {
      this.activeViewNames.add(view.name);
    }
    this.activeViewNames = new Set(this.activeViewNames);
    this.updateCombinedJql();
    this.cdr.detectChanges();
  }

  private updateCombinedJql(): void {
    const active = this.savedViews.filter(v => this.activeViewNames.has(v.name));
    if (active.length === 0) {
      this.config.jql = '';
    } else if (active.length === 1) {
      this.config.jql = active[0].jql;
    } else {
      this.config.jql = active.map(v => `(${v.jql})`).join(' OR ');
    }
  }

  clearActiveViews(): void {
    this.activeViewNames = new Set();
    this.config.jql = '';
    this.cdr.detectChanges();
  }

  loadView(view: SavedView): void {
    this.activeViewNames = new Set([view.name]);
    this.config.jql = view.jql;
    this.cdr.detectChanges();
  }

  deleteView(view: SavedView, event: MouseEvent): void {
    event.stopPropagation();
    this.savedViews = this.savedViews.filter(v => v.name !== view.name);
    this.activeViewNames.delete(view.name);
    this.activeViewNames = new Set(this.activeViewNames);
    this.persistViews();
    this.cdr.detectChanges();
  }

  ngOnInit(): void {
    this.loadViews();
    // Si no hay vistas guardadas, agregar filtro por defecto
    if (this.savedViews.length === 0) {
      this.savedViews = [{
        name: 'Activos SN3',
        jql: `project = SN3 AND status IN (Asignado, "Derivado a Desarrollo (en curso)", "Derivado a Desarrollo (pendiente)", "En análisis", Devuelto, "Pendiente Asignar", Escalated, "Próximo a liberar", Resuelto) ORDER BY created DESC`
      }];
      this.persistViews();
    }
    // Cargar caché sincrónico — aparece inmediatamente
    if (this.embedded) this.loadCache();
    if (typeof sessionStorage !== 'undefined') {
      const saved = sessionStorage.getItem('gta-jira-config');
      if (saved) {
        try {
          const s = JSON.parse(saved);
          // Solo restaurar datos no sensibles — token nunca se persiste
          this.config.jiraUrl  = s.jiraUrl  || '';
          this.config.email    = s.email    || '';
          this.config.project  = s.project  || 'SN3';
          this.config.jql      = s.jql      || this.config.jql;
        } catch {}
      }
    }
  }

  ngAfterViewInit(): void {
    // ngOnInit ya cargó el caché. Si no hay datos y hay credenciales, carga automático.
    if (this.embedded && this.allTickets.length === 0 && this.config.jiraUrl && this.config.email && this.config.token) {
      setTimeout(() => this.cargar(), 300);
    }
  }

  // --- Summary cards ---
  get totalActivos(): number { return this.allTickets.length; }

  get sinAsignar(): number {
    return this.allTickets.filter(t => t.fields.status?.name === 'Pendiente Asignar').length;
  }

  get criticosYBloqueadores(): number {
    return this.allTickets.filter(t =>
      ['Supone un impedimento', 'Crítica'].includes(t.fields.priority?.name || '')
    ).length;
  }

  get resueltosPendientes(): number {
    return this.allTickets.filter(t => t.fields.status?.name === 'Resuelto').length;
  }

  get devueltos(): number {
    return this.allTickets.filter(t => t.fields.status?.name === 'Devuelto').length;
  }

  // --- By status ---
  get byStatus(): StatItem[] {
    return this.computeStats(
      this.allTickets.map(t => t.fields.status?.name || 'Sin estado'),
      this.STATUS_ORDER
    );
  }

  // --- By priority ---
  get byPriority(): StatItem[] {
    return this.computeStats(
      this.allTickets.map(t => t.fields.priority?.name || 'TBD'),
      this.PRIORITY_ORDER
    ).map(item => ({ ...item, color: this.PRIORITY_COLORS[item.name] || '#9e9e9e' }));
  }

  // --- By type ---
  get byType(): StatItem[] {
    return this.computeStats(
      this.allTickets.map(t => t.fields.issuetype?.name || 'Sin tipo'),
      []
    );
  }

  // --- By analyst ---
  get byAnalyst(): StatItem[] {
    return this.computeStats(
      this.allTickets.map(t => t.fields.assignee?.displayName || 'Sin asignar'),
      []
    ).slice(0, 15);
  }

  // --- Oldest critical/blocker tickets ---
  get oldestCritical(): (JiraIssue & { daysOpen: number })[] {
    const activeStatuses = ['Pendiente Asignar', 'Asignado', 'En Análisis', 'Escalated'];
    return this.allTickets
      .filter(t =>
        ['Bloqueadora', 'Crítica'].includes(t.fields.priority?.name || '') &&
        activeStatuses.includes(t.fields.status?.name || '')
      )
      .map(t => ({ ...t, daysOpen: this.daysSince(t.fields.created) }))
      .sort((a, b) => b.daysOpen - a.daysOpen)
      .slice(0, 10);
  }

  // --- Load data ---
  cargar(): void {
    if (this.loading) return;
    this.loading = true;
    this.loadedCount = 0;
    this.allTickets = [];
    this.error = '';
    this.updatedAt = null;
    this.cacheTimestamp = null;

    const effectiveJql = this.buildEffectiveJql();

    if (this.embedded) {
      const parentConfig = this.jiraService.getConfig();
      this.jiraService.setConfig({ ...parentConfig, jql: effectiveJql });
    } else {
      const safe = { jiraUrl: this.config.jiraUrl, email: this.config.email, project: this.config.project, jql: effectiveJql };
      sessionStorage?.setItem('gta-jira-config', JSON.stringify(safe));
      this.jiraService.setConfig({ ...this.config, jql: effectiveJql });
    }

    this.fetchPage(undefined, effectiveJql);
  }

  private fetchPage(nextPageToken?: string, jql = ''): void {
    this.jiraService.searchTickets(nextPageToken).subscribe({
      next: (data) => {
        this.allTickets = [...this.allTickets, ...(data.issues || [])];
        this.loadedCount = this.allTickets.length;
        this.cdr.detectChanges();

        if (data.nextPageToken) {
          this.fetchPage(data.nextPageToken, jql);
        } else {
          this.loading = false;
          this.updatedAt = new Date();
          this.saveCache(jql);
          this.cacheTimestamp = null; // ya tenemos datos frescos
          this.configCollapsed = true;
          this.cdr.detectChanges();
        }
      },
      error: (err) => {
        this.error = err.error?.error || 'Error al cargar tickets';
        this.loading = false;
        this.cdr.detectChanges();
      }
    });
  }

  // --- Helpers ---
  private computeStats(values: string[], order: string[]): StatItem[] {
    const counts = new Map<string, number>();
    values.forEach(v => counts.set(v, (counts.get(v) || 0) + 1));
    const max = Math.max(...counts.values(), 1);
    const ordered = order.filter(k => counts.has(k));
    const rest = Array.from(counts.keys())
      .filter(k => !order.includes(k))
      .sort((a, b) => (counts.get(b) || 0) - (counts.get(a) || 0));
    return [...ordered, ...rest].map(name => ({
      name,
      count: counts.get(name) || 0,
      pct: Math.round(((counts.get(name) || 0) / max) * 100)
    }));
  }

  daysSince(dateStr: string): number {
    const diff = Date.now() - new Date(dateStr).getTime();
    return Math.floor(diff / (1000 * 60 * 60 * 24));
  }

  priorityColor(name: string): string {
    return this.PRIORITY_COLORS[name] || '#9e9e9e';
  }
}
