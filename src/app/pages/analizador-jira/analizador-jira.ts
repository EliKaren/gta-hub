import { Component, OnInit, OnDestroy, inject, ChangeDetectorRef } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { Subscription } from 'rxjs';
import { Header } from '../../components/header/header';
import { JiraService, JiraConfig, JiraIssue, JiraIssueDetail, JiraComment, JiraAttachment } from '../../services/jira.service';
import { ClaudeService } from '../../services/claude.service';

import { EstadisticasComponent } from '../estadisticas/estadisticas';
import { StatusPageComponent } from '../status-page/status-page';

@Component({
  selector: 'app-analizador-jira',
  standalone: true,
  imports: [FormsModule, Header, DatePipe, EstadisticasComponent, StatusPageComponent],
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
    jql: ``,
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
  activeTab: 'tickets' | 'estadisticas' | 'status' = 'tickets';

  selectedKey = '';
  selectedTicket: JiraIssueDetail | null = null;
  loadingDetail = false;

  analyzing = false;
  analysis = '';
  analysisHtml = '';
  analysisSections: { title: string; contentHtml: string; rawMd: string; copied: boolean }[] = [];
  analysisError = '';
  savedAnalysisDate: Date | null = null;
  ticketUpdatedSinceAnalysis = false;

  private saveConfig(): void {
    if (typeof sessionStorage === 'undefined') return;
    // Solo guardar datos NO sensibles — tokens y contraseñas nunca se persisten
    const safe = { jiraUrl: this.config.jiraUrl, email: this.config.email, project: this.config.project, jql: this.config.jql };
    sessionStorage.setItem('gta-jira-config', JSON.stringify(safe));
  }

  private loadConfig(): void {
    if (typeof sessionStorage === 'undefined') return;
    const raw = sessionStorage.getItem('gta-jira-config');
    if (!raw) return;
    try {
      const saved = JSON.parse(raw);
      // Restaurar solo datos no sensibles — token y contraseñas quedan vacíos
      this.config.jiraUrl  = saved.jiraUrl  || '';
      this.config.email    = saved.email    || '';
      this.config.project  = saved.project  || 'SN3';
      this.config.jql      = saved.jql      || '';
      // token: NO se restaura — el usuario lo ingresa cada sesión
    } catch {}
  }

  ngOnInit(): void {
    this.loadConfig();
  }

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
    if (n.includes('impedimento') || n.includes('bloqueadora') || n.includes('blocker')) return 'critical';
    if (n.includes('crítica') || n.includes('critica') || n.includes('critical')) return 'high';
    if (n.includes('importante') || n.includes('mayor')) return 'medium';
    if (n.includes('poco importante') || n.includes('menor') || n.includes('minor')) return 'low';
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

    this.saveConfig();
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
    this.analysisSections = [];
    this.analysisError = '';
    this.savedAnalysisDate = null;
    this.ticketUpdatedSinceAnalysis = false;
    this.loadingDetail = true;

    this.jiraService.getIssueDetail(ticket.key).subscribe({
      next: (data) => {
        this.selectedTicket = data;
        this.loadingDetail = false;
        this.loadSavedAnalysis(data);
        this.loadTicketContext(data.key);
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

  private loadSavedAnalysis(ticket: JiraIssueDetail): void {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(`gta-analysis-${ticket.key}`);
    if (!raw) return;
    try {
      const saved: { analysis: string; analyzedAt: string; ticketUpdatedAt: string } = JSON.parse(raw);
      this.analysis = saved.analysis;
      this.analysisHtml = this.markdownToHtml(saved.analysis);
      this.analysisSections = this.parseSections(saved.analysis);
      this.savedAnalysisDate = new Date(saved.analyzedAt);
      this.ticketUpdatedSinceAnalysis = ticket.fields.updated > saved.ticketUpdatedAt;
    } catch {}
  }

  private saveAnalysis(ticket: JiraIssueDetail, analysis: string): void {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`gta-analysis-${ticket.key}`, JSON.stringify({
      analysis,
      analyzedAt: new Date().toISOString(),
      ticketUpdatedAt: ticket.fields.updated,
    }));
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

    this.claudeService.analyze(this.selectedTicket, this.config, this.ticketContext).subscribe({
      next: (chunk) => {
        this.analysis += chunk;
        this.cdr.detectChanges();
      },
      complete: () => {
        this.analyzing = false;
        this.analysisSections = this.parseSections(this.analysis);
        if (this.selectedTicket) {
          this.saveAnalysis(this.selectedTicket, this.analysis);
          this.savedAnalysisDate = new Date();
          this.ticketUpdatedSinceAnalysis = false;
        }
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

  customField(val: any): string {
    if (!val) return '—';
    if (typeof val === 'string') return val;
    if (val.value) return val.value;
    if (val.name) return val.name;
    if (Array.isArray(val)) return val.map((v: any) => v.name || v.value || v).join(', ');
    return '—';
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

  copied = false;
  commentStatus: 'idle' | 'adding' | 'success' | 'error' = 'idle';
  commentError = '';

  // Edición del análisis
  editingAnalysis = false;
  editableText = '';

  // Contexto adicional por ticket
  ticketContext = '';
  showContext = false;
  contextSaved = false;

  private parseSections(md: string): { title: string; contentHtml: string; rawMd: string; copied: boolean }[] {
    const parts = md.split(/^## /m).filter(Boolean);
    return parts.map(part => {
      const newline = part.indexOf('\n');
      const title = newline === -1 ? part.trim() : part.slice(0, newline).trim();
      const body = newline === -1 ? '' : part.slice(newline + 1).trim();
      return { title, contentHtml: this.markdownToHtml(body), rawMd: `## ${title}\n\n${body}`, copied: false };
    });
  }

  copySection(section: { title: string; contentHtml: string; rawMd: string; copied: boolean }): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(section.rawMd);
      section.copied = true;
      this.cdr.detectChanges();
      setTimeout(() => { section.copied = false; this.cdr.detectChanges(); }, 2000);
    }
  }

  // --- Edición del análisis ---
  startEdit(): void {
    this.editableText = this.analysis;
    this.editingAnalysis = true;
    this.cdr.detectChanges();
  }

  saveEdit(): void {
    this.analysis = this.editableText;
    this.analysisHtml = this.markdownToHtml(this.analysis);
    this.analysisSections = this.parseSections(this.analysis);
    if (this.selectedTicket) {
      this.saveAnalysis(this.selectedTicket, this.analysis);
      this.savedAnalysisDate = new Date();
    }
    this.editingAnalysis = false;
    this.cdr.detectChanges();
  }

  cancelEdit(): void {
    this.editableText = '';
    this.editingAnalysis = false;
    this.cdr.detectChanges();
  }

  // --- Contexto adicional ---
  private readonly CONTEXT_KEY = 'gta-ticket-context';

  private loadTicketContext(key: string): void {
    if (typeof localStorage === 'undefined') return;
    this.ticketContext = localStorage.getItem(`${this.CONTEXT_KEY}-${key}`) || '';
    this.showContext = !!this.ticketContext;
  }

  saveTicketContext(): void {
    if (!this.selectedTicket || typeof localStorage === 'undefined') return;
    const key = `${this.CONTEXT_KEY}-${this.selectedTicket.key}`;
    if (this.ticketContext.trim()) {
      localStorage.setItem(key, this.ticketContext.trim());
    } else {
      localStorage.removeItem(key);
    }
    this.contextSaved = true;
    this.cdr.detectChanges();
    setTimeout(() => { this.contextSaved = false; this.cdr.detectChanges(); }, 2000);
  }

  addToJira(): void {
    if (!this.selectedTicket || !this.analysis || this.commentStatus === 'adding') return;
    this.commentStatus = 'adding';
    this.commentError = '';
    this.cdr.detectChanges();
    this.jiraService.addInternalComment(this.selectedTicket.key, this.analysis).subscribe({
      next: () => {
        this.commentStatus = 'success';
        this.cdr.detectChanges();
        setTimeout(() => { this.commentStatus = 'idle'; this.cdr.detectChanges(); }, 4000);
      },
      error: (err) => {
        this.commentStatus = 'error';
        this.commentError = err.error?.error || 'Error al agregar comentario';
        this.cdr.detectChanges();
        setTimeout(() => { this.commentStatus = 'idle'; this.cdr.detectChanges(); }, 5000);
      }
    });
  }

  copyAnalysis(): void {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(this.analysis);
      this.copied = true;
      setTimeout(() => { this.copied = false; this.cdr.detectChanges(); }, 2000);
    }
  }

  private markdownToHtml(md: string): string {
    const inline = (t: string): string => t
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/\*(.+?)\*/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

    const lines = md.split('\n');
    const out: string[] = [];
    let listOpen = '';
    let inCodeBlock = false;
    let codeLines: string[] = [];

    const closeList = () => {
      if (listOpen) { out.push(`</${listOpen}>`); listOpen = ''; }
    };

    const flushCode = () => {
      if (codeLines.length) {
        out.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
        codeLines = [];
      }
      inCodeBlock = false;
    };

    for (const raw of lines) {
      const line = raw.trimEnd();
      const trimmed = line.trim();

      // Bloque de código (triple backtick)
      if (/^```/.test(trimmed)) {
        if (inCodeBlock) { closeList(); flushCode(); }
        else { closeList(); inCodeBlock = true; }
        continue;
      }
      if (inCodeBlock) { codeLines.push(line); continue; }

      // Separador horizontal — lo omitimos (Claude lo pone entre secciones)
      if (/^---+$/.test(trimmed)) continue;

      // Blockquote — renderizar sin el símbolo ">"
      if (/^>\s?/.test(line)) {
        closeList();
        const text = line.replace(/^>\s?/, '');
        if (text.trim()) out.push(`<p>${inline(text)}</p>`);
        continue;
      }

      if (!trimmed) { closeList(); continue; }

      if (/^## /.test(line)) {
        closeList();
        out.push(`<h3>${inline(line.slice(3))}</h3>`);
      } else if (/^### /.test(line)) {
        closeList();
        out.push(`<h4>${inline(line.slice(4))}</h4>`);
      } else if (/^\d+\.\s/.test(trimmed)) {
        if (listOpen !== 'ol') { closeList(); out.push('<ol>'); listOpen = 'ol'; }
        out.push(`<li>${inline(trimmed.replace(/^\d+\.\s/, ''))}</li>`);
      } else if (/^[-*]\s/.test(trimmed)) {
        if (listOpen !== 'ul') { closeList(); out.push('<ul>'); listOpen = 'ul'; }
        out.push(`<li>${inline(trimmed.slice(2))}</li>`);
      } else {
        closeList();
        out.push(`<p>${inline(line)}</p>`);
      }
    }
    closeList();
    if (inCodeBlock) flushCode();
    return out.join('');
  }
}
