import { Component, OnInit, OnDestroy, inject, ChangeDetectorRef } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { Subscription } from 'rxjs';
import { Header } from '../../components/header/header';
import { JiraService, JiraConfig, JiraIssue, JiraIssueDetail, JiraComment, JiraAttachment } from '../../services/jira.service';
import { ClaudeService } from '../../services/claude.service';
import { EstadisticasComponent } from '../estadisticas/estadisticas';

@Component({
  selector: 'app-analizador-jira',
  standalone: true,
  imports: [FormsModule, Header, DatePipe, EstadisticasComponent],
  templateUrl: './analizador-jira.html',
  styleUrl: './analizador-jira.scss'
})
export class AnalizadorJiraComponent implements OnInit, OnDestroy {
  private jiraService = inject(JiraService);
  private claudeService = inject(ClaudeService);
  private cdr = inject(ChangeDetectorRef);

  config: JiraConfig = {
    jiraUrl: '',
    email: '',
    token: '',
    project: 'SN3',
    jql: ``
  };
  configCollapsed = false;

  loading = false;
  error = '';
  private jiraRequest: Subscription | null = null;

  tickets: JiraIssue[] = [];
  searchQuery = '';
  activeStatuses: Set<string> = new Set();
  filterOpen = false;
  nextPageToken: string | null = null;
  loadingMore = false;
  activeTab: 'tickets' | 'estadisticas' = 'tickets';

  selectedKey = '';
  selectedTicket: JiraIssueDetail | null = null;
  loadingDetail = false;

  analyzing = false;
  analysis = '';
  analysisHtml = '';
  analysisError = '';

  ngOnInit(): void {
    if (typeof sessionStorage !== 'undefined') {
      const saved = sessionStorage.getItem('gta-jira-config');
      if (saved) {
        try { this.config = JSON.parse(saved); } catch {}
      }
    }
  }

  private readonly STATUS_ORDER = [
    'Pendiente Asignar',
    'Asignado',
    'En Análisis',
    'Escalated',
    'Derivado a desarrollo (Pendiente)',
    'Derivado a desarrollo (En curso)',
    'Próximo a liberar',
    'Resuelto',
    'Devuelto',
    'Cerrado',
  ];

  get uniqueStatuses(): string[] {
    const seen = new Set<string>();
    this.tickets.forEach(t => seen.add(t.fields.status?.name || 'Sin estado'));
    return Array.from(seen).sort((a, b) => {
      const ia = this.STATUS_ORDER.indexOf(a);
      const ib = this.STATUS_ORDER.indexOf(b);
      if (ia === -1 && ib === -1) return a.localeCompare(b);
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
  }

  toggleStatus(status: string): void {
    if (this.activeStatuses.has(status)) {
      this.activeStatuses.delete(status);
    } else {
      this.activeStatuses.add(status);
    }
    this.activeStatuses = new Set(this.activeStatuses);
  }

  clearStatuses(): void {
    this.activeStatuses = new Set();
  }

  get filteredTickets(): JiraIssue[] {
    let list = this.tickets;

    if (this.activeStatuses.size > 0) {
      list = list.filter(t => this.activeStatuses.has(t.fields.status?.name || 'Sin estado'));
    }

    const q = this.searchQuery.toLowerCase();
    if (q) {
      list = list.filter(t =>
        t.key.toLowerCase().includes(q) ||
        t.fields.summary.toLowerCase().includes(q) ||
        (t.fields.assignee?.displayName || '').toLowerCase().includes(q)
      );
    }

    return list;
  }

  priorityClass(name: string = ''): string {
    const n = name.toLowerCase();
    if (n.includes('highest') || n.includes('critical') || n.includes('blocker')) return 'critical';
    if (n.includes('high') || n.includes('alta') || n.includes('sev1') || n.includes('sev2')) return 'high';
    if (n.includes('medium') || n.includes('media') || n.includes('sev3')) return 'medium';
    if (n.includes('low') || n.includes('baja') || n.includes('sev4')) return 'low';
    return 'default';
  }

  statusClass(name: string = ''): string {
    const n = name.toLowerCase();
    if (n.includes('done') || n.includes('closed') || n.includes('resolved') || n.includes('cerrado') || n.includes('resuelto')) return 'done';
    if (n.includes('progress') || n.includes('review') || n.includes('proceso') || n.includes('progreso')) return 'inprogress';
    return 'todo';
  }

  conectar(): void {
    if (this.loading) {
      this.jiraRequest?.unsubscribe();
      this.jiraRequest = null;
      this.loading = false;
      return;
    }

    this.loading = true;
    this.error = '';
    this.tickets = [];
    this.selectedTicket = null;
    this.selectedKey = '';
    this.analysis = '';
    this.analysisHtml = '';
    this.activeStatuses = new Set();
    this.nextPageToken = null;
    this.loadingMore = false;

    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem('gta-jira-config', JSON.stringify(this.config));
    }

    this.jiraService.setConfig(this.config);
    this.jiraRequest = this.jiraService.searchTickets().subscribe({
      next: (data) => {
        this.tickets = data.issues || [];
        this.nextPageToken = data.nextPageToken;
        this.loading = false;
        this.configCollapsed = true;
        this.jiraRequest = null;
        this.cdr.detectChanges();
      },
      error: (err) => {
        if (err.name === 'TimeoutError') {
          this.error = 'Tiempo de espera agotado. Verificá la URL de Jira y tu conexión a internet.';
        } else {
          this.error = err.error?.error || err.message || 'Error al conectar con Jira';
        }
        this.loading = false;
        this.jiraRequest = null;
        this.cdr.detectChanges();
      }
    });
  }

  ngOnDestroy(): void {
    this.jiraRequest?.unsubscribe();
  }

  cargarMas(): void {
    if (!this.nextPageToken || this.loadingMore) return;
    this.loadingMore = true;
    this.jiraService.searchTickets(this.nextPageToken).subscribe({
      next: (data) => {
        this.tickets = [...this.tickets, ...(data.issues || [])];
        this.nextPageToken = data.nextPageToken;
        this.loadingMore = false;
        this.cdr.detectChanges();
      },
      error: (err) => {
        this.error = err.error?.error || 'Error al cargar más tickets';
        this.loadingMore = false;
        this.cdr.detectChanges();
      }
    });
  }

  selectTicket(ticket: JiraIssue): void {
    if (this.selectedKey === ticket.key) return;
    this.selectedKey = ticket.key;
    this.selectedTicket = null;
    this.analysis = '';
    this.analysisHtml = '';
    this.analysisError = '';
    this.loadingDetail = true;

    this.jiraService.getIssueDetail(ticket.key).subscribe({
      next: (data) => {
        this.selectedTicket = data;
        this.loadingDetail = false;
        this.cdr.detectChanges();
      },
      error: (err) => {
        this.loadingDetail = false;
        this.error = err.error?.error || 'Error al cargar el ticket';
        this.selectedKey = '';
        this.cdr.detectChanges();
      }
    });
  }

  getCommentHtml(comment: JiraComment, ticket: JiraIssueDetail): string {
    const rendered = ticket.renderedFields?.comment?.comments?.find(c => c.id === comment.id);
    return rendered?.body || '';
  }

  analizar(): void {
    if (!this.selectedTicket) return;
    this.analyzing = true;
    this.analysis = '';
    this.analysisHtml = '';
    this.analysisError = '';

    this.claudeService.analyze(this.selectedTicket, this.config).subscribe({
      next: (chunk) => {
        this.analysis += chunk;
        this.analysisHtml = this.markdownToHtml(this.analysis);
        this.cdr.detectChanges();
      },
      complete: () => {
        this.analyzing = false;
        this.cdr.detectChanges();
        setTimeout(() => {
          document.querySelector('.itil-analysis')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 100);
      },
      error: (err) => {
        this.analysisError = err.message || 'Error al analizar. Verificá que Claude CLI esté disponible y autenticado.';
        this.analyzing = false;
        this.cdr.detectChanges();
      }
    });
  }

  attachmentIcon(filename: string): string {
    const ext = filename.split('.').pop()?.toLowerCase();
    const icons: Record<string, string> = { sql: '🗄️', txt: '📄', csv: '📊', log: '📋', xml: '📰', json: '📰', pdf: '📕', png: '🖼️', jpg: '🖼️', jpeg: '🖼️' };
    return icons[ext || ''] || '📎';
  }

  isTextAttachment(att: JiraAttachment): boolean {
    const ext = att.filename.split('.').pop()?.toLowerCase() || '';
    return ['txt', 'sql', 'csv', 'log', 'xml', 'json', 'md', 'ini', 'cfg', 'properties'].includes(ext);
  }

  formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  }

  copyAnalysis(): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(this.analysis);
    }
  }

  private markdownToHtml(md: string): string {
    const inline = (t: string): string => t
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`(.+?)`/g, '<code>$1</code>');

    const lines = md.split('\n');
    const out: string[] = [];
    let listOpen = '';

    const closeList = () => {
      if (listOpen) { out.push(`</${listOpen}>`); listOpen = ''; }
    };

    for (const raw of lines) {
      const line = raw.trimEnd();
      if (!line.trim()) { closeList(); continue; }

      if (/^## /.test(line)) {
        closeList();
        out.push(`<h3>${inline(line.slice(3))}</h3>`);
      } else if (/^### /.test(line)) {
        closeList();
        out.push(`<h4>${inline(line.slice(4))}</h4>`);
      } else if (/^\d+\.\s/.test(line)) {
        if (listOpen !== 'ol') { closeList(); out.push('<ol>'); listOpen = 'ol'; }
        out.push(`<li>${inline(line.replace(/^\d+\.\s/, ''))}</li>`);
      } else if (/^[-*]\s/.test(line)) {
        if (listOpen !== 'ul') { closeList(); out.push('<ul>'); listOpen = 'ul'; }
        out.push(`<li>${inline(line.slice(2))}</li>`);
      } else {
        closeList();
        out.push(`<p>${inline(line)}</p>`);
      }
    }
    closeList();
    return out.join('');
  }
}
