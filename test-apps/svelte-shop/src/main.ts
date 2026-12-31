import { mountPanel } from 'hovertrace/panel'
import { mount } from 'svelte'
import App from './App.svelte'

mount(App, { target: document.getElementById('app')! })
mountPanel()
