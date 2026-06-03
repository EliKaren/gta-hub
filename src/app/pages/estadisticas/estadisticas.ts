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

  loading = false;
  loadedCount = 0;
  allTickets: JiraIssue[] = [];
  error = '';
  updatedAt: Date | null = null;
  configCollapsed = false;

  private readonly STATUS_ORDER = [
    'Pendiente Asignar', 'Asignado', 'En Análisis', 'Escalated',
    'Derivado a desarrollo (Pendiente)', 'Derivado a desarrollo (En curso)',
    'Próximo a liberar', 'Resuelto', 'Devuelto', 'Cerrado'
  ];

  private readonly PRIORITY_ORDER = ['Bloqueadora', 'Crítica', 'Mayor', 'Menor', 'Trivial', 'TBD'];

  private readonly PRIORITY_COLORS: Record<string, string> = {
    'Bloqueadora': '#7b1fa2',
    'Crítica': '#c62828',
    'Mayor': '#ef6c00',
    'Menor': '#1565c0',
    'Trivial': '#757575',
    'TBD': '#bdbdbd'
  };

  ngOnInit(): void {
    if (typeof sessionStorage !== 'undefined') {
      const saved = sessionStorage.getItem('gta-jira-config');
      if (saved) {
        try {
          const s = JSON.parse(saved);
          this.config = { ...this.config, jiraUrl: s.jiraUrl, email: s.email, token: s.token };
        } catch {}
      }
    }
  }

  ngAfterViewInit(): void {
    if (this.embedded && this.config.jiraUrl && this.config.email && this.config.token) {
      setTimeout(() => this.cargar(), 200);
    }
  }

  // --- Summary cards ---
  get totalActivos(): number { return this.allTickets.length; }

  get sinAsignar(): number {
    return this.allTickets.filter(t => t.fields.status?.name === 'Pendiente Asignar').length;
  }

  get criticosYBloqueadores(): number {
    return this.allTickets.filter(t =>
      ['Bloqueadora', 'Crítica'].includes(t.fields.priority?.name || '')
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

    if (this.embedded) {
      // En modo embebido: usa credenciales del padre (ya en JiraService) + JQL propio
      const parentConfig = this.jiraService.getConfig();
      this.jiraService.setConfig({ ...parentConfig, jql: this.config.jql });
    } else {
      sessionStorage?.setItem('gta-jira-config', JSON.stringify(this.config));
      this.jiraService.setConfig(this.config);
    }

    this.fetchPage();
  }

  private fetchPage(nextPageToken?: string): void {
    this.jiraService.searchTickets(nextPageToken).subscribe({
      next: (data) => {
        this.allTickets = [...this.allTickets, ...(data.issues || [])];
        this.loadedCount = this.allTickets.length;
        this.cdr.detectChanges();

        if (data.nextPageToken) {
          this.fetchPage(data.nextPageToken);
        } else {
          this.loading = false;
          this.updatedAt = new Date();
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
