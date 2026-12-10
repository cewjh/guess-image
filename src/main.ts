import './styles/app.css';
import { mount } from 'svelte';
import App from './App.svelte';

const target = document.getElementById('app');

if (!target) {
  throw new Error('Uygulama kök öğesi (#app) bulunamadı.');
}

const app = mount(App, {
  target,
});

export default app;
