import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { timeout } from 'rxjs/operators';

export interface JiraConfig {
  jiraUrl: string;
  email: string;
  token: string;
  project: string;
  jql: string;
}

export interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    status: { name: string };
    priority: { name: string };
    issuetype: { name: string };
    assignee: { displayName: string; emailAddress: string } | null;
    reporter: { displayName: string; emailAddress: string };
    created: string;
    updated: string;
  };
}

export interface JiraComment {
  id: string;
  author: { displayName: string };
  body: any;
  created: string;
  updated: string;
}

export interface JiraAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  content: string;
  author: { displayName: string };
  created: string;
}

export interface JiraIssueDetail extends JiraIssue {
  fields: JiraIssue['fields'] & {
    description: any;
    comment: {
      comments: JiraComment[];
      total: number;
    };
    attachment: JiraAttachment[];
  };
  renderedFields: {
    description: string;
    comment: {
      comments: Array<{ id: string; body: string }>;
    };
  };
}

@Injectable({ providedIn: 'root' })
export class JiraService {
  private http = inject(HttpClient);
  private config: JiraConfig = { jiraUrl: '', email: '', token: '', project: 'SN3', jql: '' };

  setConfig(config: JiraConfig): void {
    this.config = { ...config };
  }

  getConfig(): JiraConfig {
    return { ...this.config };
  }

  searchTickets(nextPageToken?: string): Observable<{ issues: JiraIssue[]; nextPageToken: string | null }> {
    const body = nextPageToken ? { ...this.config, nextPageToken } : this.config;
    return this.http.post<{ issues: JiraIssue[]; nextPageToken: string | null }>('/api/jira/search', body)
      .pipe(timeout(20000));
  }

  getIssueDetail(key: string): Observable<JiraIssueDetail> {
    return this.http.post<JiraIssueDetail>('/api/jira/issue', { ...this.config, key })
      .pipe(timeout(20000));
  }
}
