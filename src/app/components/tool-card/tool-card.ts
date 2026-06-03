import { Component, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';

export interface Tool {
  id: string;
  icon: string;
  title: string;
  description: string;
  badge: string;
  badgeType: 'active' | 'soon' | 'new';
  enabled: boolean;
}

@Component({
  selector: 'app-tool-card',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './tool-card.html',
  styleUrl: './tool-card.scss'
})
export class ToolCardComponent {
  @Input() tool!: Tool;
  @Output() toolClick = new EventEmitter<string>();

  onClick() {
    if (this.tool.enabled) {
      this.toolClick.emit(this.tool.id);
    }
  }
}