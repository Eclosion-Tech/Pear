# Connect a personal Google Calendar

In **Workspace settings → Google Calendar**, choose **Connect Google Calendar**, sign in, select calendars, and click **Import calendar**. Use **Add calendars** on an existing connection to select more from the same account. Each imported calendar has its own private Pear database page showing just that calendar's events. Sharing a source page shares its imported rows with that page's readers. Only the person who connected a source can send changes to Google through that connection.

To see calendars together, open a document and type `/database view` in an empty block. Choose **Database view**, select the source calendars, click **Save sources**, and pick **Calendar** in the layout menu. Use **Sources** to change the block’s saved selection. The checkboxes above the calendar temporarily hide individual sources. Each source database keeps its own view. A shared Google occurrence appears once with its source colors. Open the card to choose a calendar copy and see that row's notes. Dragging a shared card asks which source to edit.

To give an embedded calendar more vertical space, open the page’s **••• → Page layout** and turn on **Compact header**. Select the title to reveal the breadcrumb and edit the title or icon. You can also turn on **Full width** to give the calendar more space across the page. Pear remembers these choices per page on this device. Standalone calendar pages already use a compact header.

Switch between Month, Week, Day, and Agenda using the view selector. Selecting a date opens that day. Times in the grid use the displayed browser time zone. All-day dates retain their calendar dates. Pear imports the previous calendar month, this month and the next twelve months. Opening an event shows the source calendar and schedule in its Pear row. Local notes remain attached when an event moves or disappears from the import window.

**Connect Google Calendar** requests permission to create and edit events. Editing is on by default wherever Google allows it. To prevent changes from Pear, open **Workspace settings → Google Calendar** and turn on **Read-only** for that calendar. Incoming events still sync. The setting applies only to that calendar in Pear and leaves the Google authorization in place. You can turn it off again without reconnecting.

If Google only allows viewing, **Read-only** stays checked and disabled. If your Google account can edit that calendar but Pear has an older view-only grant, choose **Re-sync permissions**, sign in, then choose **Apply permissions**. Pear keeps the database, notes, read-only setting and references from combined views.

If a shared calendar shows **Read-only in this session**, open **Manage connection**. When another Pear identity owns the original connection, choose **Connect Google Calendar**, select your calendar, and choose **Import calendar**. To use the new copy in a combined view, replace the old source under **Sources**.

A writable source supports **New event**, dragging an occurrence to another date or time, resizing its bottom edge in the hourly grid, or editing the schedule in the row. Click an empty hour to create a timed event. Select **Undo** after Google confirms a move to restore the previous schedule. A recurring event edit applies to that occurrence. Google may notify guests when its schedule changes.

## Google event colors

You can use different colors for people or activities on a single calendar. Set the event color in Google Calendar. After sync, Pear uses that color in the month grid, the day’s event list, Week, Day and Agenda. Timed events have a colored edge and explicitly colored all-day events have a solid background. Events with the default color use their calendar’s color, including any fallback you chose in a combined view.

Pear reads standard Google event colors. Custom Google label palettes are not imported. Changing a time in Pear leaves the Google color unchanged. Already connected calendars refresh their existing events automatically after the upgrade.

![Sample events on one color-coded calendar in Touch mode](assets/google-calendar-event-colors.png)

[See the same sample calendar in Week view](assets/google-calendar-event-colors-week.png)

## Choosing a calendar view

On a full calendar page, use the view picker beside **Today**. Pear remembers your choice for that calendar on this device. **Month** shows a calendar month. **Month · This week first** starts with the current Sunday through Saturday and shows four more weeks. The arrows move one week at a time. **Today** returns to the current week and resumes following the date.

**Week** and **Day** open near the current local time. The red line moves with the clock. Scroll to browse a different time, then press **Today** to return. **Agenda** opens at the first day with events on or after today when available.

Use **••• → Calendar options** for filters, sorting, layout and calendar sources where available. Select the page title for page settings. **New from page template** is under **•••**.

## Using a touchscreen

Open **••• → This device → Touch mode** on any calendar or document. You can also use the gear beside your name or **Settings → Appearance → Display mode**. Standard is the default. The setting applies across workspaces in this browser profile or desktop installation. Switching modes keeps the current calendar view and leaves other devices unchanged.

In either month view, tap a date to see all its events, including those behind **+ more**. Select an event from the list to open it.

Tap **New event** to create an appointment or tap an existing event and choose **Edit time**. Use **−1 day** or **+1 day** to move both dates. Timed events also offer **−15 min** and **+15 min**. Check the calendar and times before saving. Tap **Cancel** to discard the draft or **Undo** after Google confirms a move.

Touch mode disables dragging and resizing events to prevent changes while scrolling. Switching modes leaves Google access permissions unchanged.

## Configure a test host

1. Enable the Google Calendar API in the Google Cloud project for your Pear host. For a personal Google test account, configure an External audience in Testing, add the account as a test user, and declare `calendar.calendarlist.readonly` and `calendar.events` in Google Auth Platform’s Data Access settings. Existing connections can still use the older `calendar.events.readonly` grant.
2. Create a **Web application** OAuth client named Pear. Register the redirects for the environments that will use that client.

   | Purpose | Authorized redirect URI |
   | --- | --- |
   | Syntropy sign-in for hosted Pear | `https://auth.pear.pro/interaction/federated/google/callback` |
   | Hosted Pear Calendar connection | `https://www.pear.pro/integrations/google-calendar/callback` and `https://pear.pro/integrations/google-calendar/callback` |
   | Standalone local test | `http://localhost:3001/integrations/google-calendar/callback` |
   | Local cloud-wrapper test | `http://localhost:3005/integrations/google-calendar/callback` |

   In the Syntropy dashboard, open the Pear web auth client’s social connections. Configure Google with the client ID and secret, using the sign-in scopes `openid email profile`. Syntropy obtains the Google identity and issues a Pear session. Calendar requests its own offline grant when someone connects a calendar using the same client. Pear Mail currently uses IMAP with an app password. A Gmail connector can request its own mail grant in this project.
3. Configure the following worker environment variables (the Orcha manager environment on Pear Cloud). Store secret values in the host secret store.

   | Variable | Value |
   | --- | --- |
   | `PEAR_GOOGLE_CALENDAR_ORIGIN` | Browser origin, for example `http://localhost:3001`, without a trailing slash |
   | `PEAR_GOOGLE_CLIENT_ID` | Google web client ID |
   | `PEAR_GOOGLE_CLIENT_SECRET` | Google web client secret |
   | `PEAR_GOOGLE_CALENDAR_PRIVATE_KEY_B64` | Base64-encoded RSA private key in PEM format, at least 3072 bits. Use the same key across workers serving the workspace. |
   | `SPACETIMEDB_TOKEN` | Existing workspace publisher token (Orcha supplies this per workspace) |

   To generate the encryption key, pipe `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 | openssl base64 -A` directly into your secret manager.

4. Install the updated database module, web app and worker together. Open workspace settings on the registered origin. Google authorization uses an authorization code, PKCE, and a state value tied to the current browser tab and Pear principal. The browser encrypts the code and verifier for the worker. The worker stores the refresh token encrypted in a private table.

## Test the connection

Add a note to one occurrence of a recurring meeting. Move just that occurrence in Google. On the next successful sync, its date changes in Pear and the note stays with it. Check an all-day event spanning midnight and a cancelled occurrence as well. Each active calendar is checked about once a minute. Monthly reconciliation extends the import window. An expired Google sync cursor triggers a full reconciliation.

If Google revokes the grant, use **Re-sync permissions** on the existing connection. **Pause** stops background updates until you choose **Resume**. **Disconnect** removes the stored grant and stops syncing. Previously imported rows and notes remain in Pear. Importing after disconnect creates a new database. To revoke the app’s Google authorization, remove the connection in your Google account. Workspace JSON exports include the event pages and omit the live connection.
