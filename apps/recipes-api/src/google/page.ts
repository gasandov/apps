import { html } from 'hono/html';

/**
 * What a person sees when a sign-in ends and nobody knows where it began, such as when they reload
 * the page or take too long. The only page of the API, so its few texts are here.
 */
export const lostPage = (siteOrigin: string) =>
  html`<!doctype html>
    <html lang="es-MX">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <title>Recetas</title>
        <style>
          body {
            font:
              1.125rem/1.5 system-ui,
              sans-serif;
            max-width: 32rem;
            margin: 15vh auto;
            padding: 0 1.5rem;
          }
        </style>
      </head>
      <body>
        <h1>No se pudo entrar con Google</h1>
        <p>Tus recetas siguen en tu dispositivo y no cambió nada.</p>
        <p>Vuelve a la app Recetas e inténtalo de nuevo desde Ajustes.</p>
        <p><a href="${siteOrigin}/settings?section=sync">Abrir Recetas en la web</a></p>
      </body>
    </html>`;
