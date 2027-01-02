import { BootstrapContext, bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { config } from './app/app.config.server';

// Used only by the production build, to write the HTML of prerendered pages.
// Nothing here is deployed: the site has no server.
export default (context: BootstrapContext) => bootstrapApplication(App, config, context);
