import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () => import('./pages/dashboard/dashboard.page').then((m) => m.DashboardPage),
  },
  {
    path: 'alarmes',
    loadComponent: () => import('./pages/alarms/alarms.page').then((m) => m.AlarmsPage),
  },
  {
    path: 'patient/:deviceId',
    loadComponent: () => import('./pages/patient/patient.page').then((m) => m.PatientPage),
  },
  { path: '**', redirectTo: '' },
];
