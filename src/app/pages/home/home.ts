import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Header } from '../../components/header/header';
import { ToolCardComponent } from '../../components/tool-card/tool-card';
import { Modal } from '../../components/modal/modal';

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [FormsModule, Header, ToolCardComponent, Modal],
  templateUrl: './home.html',
  styleUrl: './home.scss'
})
export class HomeComponent {
  private router = inject(Router);

  searchQuery = '';
  modalOpen = false;
  activeTool = '';

  tools = [
    {
      id: 'analizador-jira',
      icon: '🔍',
      title: 'Gestor de Procedimientos e Incidentes',
      description: 'Gestioná tickets de Jira con guía ITIL, análisis de incidentes y estadísticas operativas.',
      badge: 'Activo',
      badgeType: 'active' as 'active',
      enabled: true
    },
    {
      id: 'replicar-bd',
      icon: '🗄️',
      title: 'Replicar configuraciones',
      description: 'Replicá parámetros en las 28 bases Oracle y PostgreSQL desde una sola pantalla.',
      badge: 'Próximamente',
      badgeType: 'soon' as 'soon',
      enabled: false
    }
  ];

  get filteredTools() {
    const q = this.searchQuery.toLowerCase();
    return this.tools.filter(t =>
      t.title.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q)
    );
  }

  get activeTool_() {
    return this.tools.find(t => t.id === this.activeTool);
  }

  onToolClick(toolId: string) {
    if (toolId === 'analizador-jira') {
      this.router.navigate(['/analizador-jira']);
      return;
    }
    this.activeTool = toolId;
    this.modalOpen = true;
  }

  closeModal() {
    this.modalOpen = false;
    this.activeTool = '';
  }
}
