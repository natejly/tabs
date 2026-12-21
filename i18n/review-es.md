# es review (short and ambiguous keys)

Read all 3,092 keys that carry source context (every key is three words or fewer) against the Spanish catalog, and opened the call site for each doubtful one. Style (tuteo, Apple wording: Ajustes, Papelera, Mostrar en el Finder, Acercar/Alejar) was already consistent. 42 corrections; placeholders unchanged.

| English key | Before | After | Why |
|---|---|---|---|
| Issued by | (missing) | Emitido por | Missing from es.json (certificate field); English would show. |
| SHA-256 fingerprint | (missing) | Huella SHA-256 | Missing from es.json (certificate field). |
| Valid from | (missing) | Válido desde | Missing from es.json (certificate field). |
| Valid until | (missing) | Válido hasta | Missing from es.json (certificate field). |
| Composer | Compositor | Cuadro de mensaje | Settings section for the chat input box; 'Compositor' is a literal false friend. macOS says campo/cuadro de texto. |
| More composer controls | Más controles del compositor | Más controles del cuadro de mensaje | Follows Composer. |
| Rich text composer | Compositor de texto enriquecido | Cuadro de mensaje de texto enriquecido | Follows Composer. |
| A drafted message waits in the composer. Read it before you send. | Hay un mensaje redactado esperando en el compositor. Léelo antes de enviarlo. | Hay un mensaje redactado esperando en el cuadro de mensaje. Léelo antes de enviarlo. | Follows Composer (longer key, same term). |
| Fly into the composer | Volar al compositor | Volar al cuadro de mensaje | Follows Composer (longer key, same term). |
| Keep composer context visible | Mantener visible el contexto del compositor | Mantener visible el contexto del cuadro de mensaje | Follows Composer (longer key, same term). |
| The conversation goes back to before that message and it returns to the composer. Your files stay as they are. | La conversación vuelve a antes de ese mensaje y este regresa al compositor. Tus archivos se quedan como están. | La conversación vuelve a antes de ese mensaje y este regresa al cuadro de mensaje. Tus archivos se quedan como están. | Follows Composer (longer key, same term). |
| Answer | Responder | Respuesta | Section heading above the answer text (noun), not the verb 'Responder'. |
| Authored | Creado por | Creadas por ti | Tab of PRs the user authored; 'Creado por' had no object and read as unfinished. |
| Check out | Obtener | Hacer checkout | Git checkout button on a pull request; 'Obtener' reads as download. Matches 'comando de checkout' used elsewhere. |
| Default | Predeterminada | Predeterminado | Option label used with masculine defaults ('Predeterminado del sistema', 'Usar el predeterminado'); feminine form was wrong for most selects. |
| Quick | Rápida | Rápido | Mode option (Quick/Advanced, Exact/Quick); feminine 'Rápida' had no noun. |
| Hand off | Pasar | Traspasar | Button that passes the session to a Bot; bare 'Pasar' is ambiguous. Matches 'Traspaso' (Handoff). |
| Them | Ellos | Otros | Meeting speaker label for the other side of a call; 'Ellos' is stiff alone (same fix as fr, 'Autres'). |
| Me + Them | Yo + Ellos | Yo + Otros | Follows Them. |
| Steer | Dirigir | Redirigir | Follow-up mode (steer vs queue): redirect a running turn; 'Dirigir' means 'to direct/manage'. |
| Revise | Revisar de nuevo | Modificar | Approval-card button that focuses the composer to ask for changes; 'Revisar de nuevo' reads as re-review. |
| Reclaim | Recuperar | Recuperar espacio | Disk-space button next to 'Compacting…'; bare 'Recuperar' reads as restore. |
| Part | Parte | Componente | Column header of the resource table (Part, Processes, CPU); 'Parte' reads as a portion. |
| For | Para | Durante | Label before a number plus unit (duration); 'Para' is wrong. |
| Kill | Terminar | Forzar salida | SIGKILL button; macOS Activity Monitor says 'Forzar salida'. 'Terminar' collided with 'Finalizar proceso'. |
| Max | Máx. | Máximo | Effort level; its siblings (Bajo, Medio, Alto) are spelled out, the abbreviation 'Máx.' is cryptic. |
| Override | Reemplazar | Anular | Button to replace an already decided question/answer; 'Reemplazar' means find-and-replace. |
| Wrap | Ajustar | Ajustar líneas | Line wrap toggle; 'Ajustar' collided with Fit ('Ajustar'). |
| Seek | Buscar en el tiempo | Posición | Slider aria-label for the audio position; 'Buscar en el tiempo' is odd. |
| Put it in | Ponlo | Colócalo en | Label above a folder picker ('Put it in: folder'); 'Ponlo' lacked the preposition. |
| Room on | Espacio en | Hay espacio en | Start of 'Room on <machine>, start new session'; 'Espacio en' is a fragment. |
| Needs you | Te necesita | Requiere tu atención | 'Te necesita' reads as a person needing you; this is a Bot waiting on the user. |
| Needs you: | Te necesita: | Requiere tu atención: | Follows Needs you. |
| Nothing needs you. | Nada te necesita. | Nada requiere tu atención. | Follows Needs you. |
| Not there | No está ahí | No encontrado | Status of a login/grant that no longer exists; 'No está ahí' is colloquial. |
| Not trusted (default) | Sin confianza (predeterminado) | No de confianza (predeterminado) | 'Sin confianza' means 'without confidence'; consistent with 'Sitios de confianza'. |
| Stage | Escenario | Stage | Product term for the side panel: 'Hide Stage', 'Show Stage', 'Dock in the Stage' and every long key already keep it in English; only this key and 'Resize Stage' said 'Escenario'. |
| Resize Stage | Cambiar el tamaño del escenario | Cambiar el tamaño del Stage | Follows Stage. |
| Bot computer setup | Configuración de la computadora del Bot | Configuración del equipo del Bot | 'Computer' is 'equipo' throughout (Computer, Add a computer, This computer, Bot's computer); 'computadora' was the outlier. |
| Bot computers | Computadoras de los Bots | Equipos de los Bots | Same: equipo. |
| Reset computer | Restablecer computadora | Restablecer equipo | Same: equipo. |
| {name}'s computer | Computadora de {name} | Equipo de {name} | Same: equipo. |

## Left as is on purpose
- Up / Down: the same key is a list-reorder button and an arrow-key name; 'Arriba/Abajo' works for both.
- Build ('Crear'), Bypass ('Omitir', matches 'Omitir permisos'), Settle ('Cerrar', matches glossary 'Cerradas'), Badge, Heartbeat, Concierge routing, Health ('Estado'), Serving ('Servicio').
- Regional mix: 'Añadir' (Spain) next to 'Costo', 'Respaldo', 'video' (Latin America). Not changed key by key; one variant decision for the whole file is an owner call.
- Merge is 'Combinar' (GitHub Spanish says 'Fusionar'); consistent in the file, so kept.

## Scope note
Four keys with context were missing from es.json (Issued by, SHA-256 fingerprint, Valid from, Valid until); the test requires every key, so they must be added. Four longer keys containing 'composer' were fixed with it for consistency.
