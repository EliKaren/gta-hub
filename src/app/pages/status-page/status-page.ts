import { Component, OnInit, inject, ChangeDetectorRef } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { JiraService, JiraConfig, JiraIssue, JiraIssueDetail } from '../../services/jira.service';

export interface StatusFilter {
  id: string;
  nombre: string;
  jql: string;
}

export interface KanbanColumn {
  status: string;
  tickets: JiraIssue[];
}

@Component({
  selector: 'app-status-page',
  standalone: true,
  imports: [FormsModule, DatePipe],
  templateUrl: './status-page.html',
  styleUrl: './status-page.scss'
})
export class StatusPageComponent implements OnInit {
  private http = inject(HttpClient);
  private jiraService = inject(JiraService);
  private cdr = inject(ChangeDetectorRef);

  filters: StatusFilter[] = [];
  selectedFilter: StatusFilter | null = null;
  tickets: JiraIssue[] = [];
  loading = false;
  loadingMore = false;
  nextPageToken: string | null = null;
  error = '';

  // Modal
  selectedTicket: JiraIssueDetail | null = null;
  loadingDetail = false;
  modalOpen = false;

  private readonly COLUMN_ORDER = [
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

  private readonly PRIORITY_COLORS: Record<string, string> = {
    'Supone un impedimento': '#7b1fa2',
    'Crítica':               '#c62828',
    'Importante':            '#ef6c00',
    'Poco importante':       '#1565c0',
    'Trivial':               '#757575',
    'TBD':                   '#bdbdbd',
  };

  ngOnInit(): void {
    this.http.get<StatusFilter[]>('/api/status/filters').subscribe({
      next: (f) => {
        this.filters = f;
        if (f.length > 0) {
          this.selectedFilter = f[0];
          this.cargar();
        }
        this.cdr.detectChanges();
      },
      error: () => { this.cdr.detectChanges(); }
    });
  }

  get columns(): KanbanColumn[] {
    const map = new Map<string, JiraIssue[]>();
    this.tickets.forEach(t => {
      const s = t.fields.status?.name || 'Sin estado';
      if (!map.has(s)) map.set(s, []);
      map.get(s)!.push(t);
    });
    const ordered = this.COLUMN_ORDER.filter(s => map.has(s)).map(s => ({ status: s, tickets: map.get(s)! }));
    const rest = Array.from(map.entries()).filter(([s]) => !this.COLUMN_ORDER.includes(s)).map(([s, t]) => ({ status: s, tickets: t }));
    return [...ordered, ...rest];
  }

  onFilterChange(): void {
    this.tickets = [];
    this.nextPageToken = null;
    this.error = '';
    if (this.selectedFilter) this.cargar();
  }

  cargar(): void {
    if (!this.selectedFilter || this.loading) return;
    this.loading = true;
    this.tickets = [];
    this.nextPageToken = null;
    this.fetchPage();
  }

  cargarMas(): void {
    if (!this.nextPageToken || this.loadingMore) return;
    this.loadingMore = true;
    this.fetchPage(this.nextPageToken);
  }

  private fetchPage(token?: string): void {
    const config = this.jiraService.getConfig();
    this.http.post<{ issues: JiraIssue[]; nextPageToken: string | null }>('/api/status/tickets', {
      jiraUrl: config.jiraUrl,
      email: config.email,
      token: config.token,
      jql: this.selectedFilter!.jql,
      nextPageToken: token,
    }).subscribe({
      next: (data) => {
        this.tickets = token ? [...this.tickets, ...(data.issues || [])] : (data.issues || []);
        this.nextPageToken = data.nextPageToken;
        this.loading = false;
        this.loadingMore = false;
        this.cdr.detectChanges();
      },
      error: (err) => {
        this.error = err.error?.error || 'Error al cargar tickets';
        this.loading = false;
        this.loadingMore = false;
        this.cdr.detectChanges();
      }
    });
  }

  openTicket(ticket: JiraIssue): void {
    this.modalOpen = true;
    this.selectedTicket = null;
    this.loadingDetail = true;
    this.jiraService.getIssueDetail(ticket.key).subscribe({
      next: (data) => { this.selectedTicket = data; this.loadingDetail = false; this.cdr.detectChanges(); },
      error: () => { this.loadingDetail = false; this.modalOpen = false; this.cdr.detectChanges(); }
    });
  }

  closeModal(): void {
    this.modalOpen = false;
    this.selectedTicket = null;
  }

  priorityColor(name: string = ''): string {
    return this.PRIORITY_COLORS[name] || '#9e9e9e';
  }

  daysSince(dateStr: string): number {
    return Math.floor((Date.now() - new Date(dateStr).getTime()) / 86400000);
  }

  getLinkLabel(link: any): string {
    const type = link.type?.name || '';
    if (link.outwardIssue) return `${link.type?.outward || type}: ${link.outwardIssue.key}`;
    if (link.inwardIssue) return `${link.type?.inward || type}: ${link.inwardIssue.key}`;
    return type;
  }

  getLinkedIssue(link: any): any {
    return link.outwardIssue || link.inwardIssue || null;
  }

  getCommentHtml(commentId: string): string {
    const rendered = this.selectedTicket?.renderedFields?.comment?.comments?.find((c: any) => c.id === commentId);
    return rendered?.body || '';
  }

  compareFilters(a: StatusFilter, b: StatusFilter): boolean {
    return a?.id === b?.id;
  }
}
