import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { JiraIssueDetail, JiraConfig } from './jira.service';

@Injectable({ providedIn: 'root' })
export class ClaudeService {

  analyze(ticket: JiraIssueDetail, config: JiraConfig, context = ''): Observable<string> {
    return new Observable<string>(observer => {
      const controller = new AbortController();

      fetch('/api/claude/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ticket,
          jiraUrl: config.jiraUrl,
          email: config.email,
          token: config.token,
          context,
        }),
        signal: controller.signal,
      }).then(async (response) => {
        if (!response.ok) {
          const text = await response.text();
          observer.error(new Error(text));
          return;
        }

        const reader = response.body!.getReader();
        const decoder = new TextDecoder();

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          if (chunk.includes('[ERROR]:')) {
            observer.error(new Error(chunk.replace('[ERROR]:', '').trim()));
            return;
          }
          observer.next(chunk);
        }
        observer.complete();
      }).catch(err => {
        if (err.name !== 'AbortError') observer.error(err);
      });

      return () => controller.abort();
    });
  }
}
