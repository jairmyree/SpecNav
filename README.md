# Spec Navigator

Spec Navigator turns OpenAPI 3.x and Swagger 2.0 JSON documents into a searchable reference you can run locally.

## Run locally

With Node.js 18 or newer, run `npm start` in this folder and open <http://127.0.0.1:3000>. There are no dependencies to install. If port 3000 is taken, set the `PORT` environment variable before starting the server.

## Open and explore a spec

Paste JSON, upload a `.json` file, or enter a direct URL that permits browser requests via CORS. **Load OpenAI example** fetches the OpenAI specification from GitHub. Pasted and uploaded documents are processed in the browser, are not sent to the local server, and do not persist across reloads.

Search by HTTP method, path, operation ID, schema name, or nested field. Use the sidebar filters to narrow results, and press `/` to focus search. In an endpoint or component, **References in this entry** links to same-document `$ref` JSON Pointers, including nested definitions. Use the breadcrumb or browser Back to retrace your steps, and expand **Raw JSON** to see the formatted source.

When another object references the current entry, **Referenced From** links back to the exact object that contains each `$ref`.

Use **Entry order** in the sidebar to switch between **Alphabetical (A–Z)** and **Original JSON**. It applies to navigation lists, structured fields, and the formatted JSON preview. Arrays stay in their original order, and search results still prioritize the best matches.

## Compare two versions

Open **Spec Diff** in the top bar. Paste, upload, or fetch the older spec under **Before** and the newer one under **After**, then click **Compare specs**. The report groups changes by endpoints, webhooks, components, and document metadata. Filter by change type or search for an entry or field, then expand an entry to see its before-and-after values. The comparison ignores JSON object key order, compares array order, and does not resolve references or judge whether changes are breaking.

The viewer does not call API endpoints or resolve external references or named JSON Schema anchors. It browses the document rather than validating it against the full OpenAPI schema.
