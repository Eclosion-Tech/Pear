//! Google owns the event fields. Pear owns the row body, access and notes.
use crate::access_control::{
    helpers::{can_write_page, require_workspace_principal},
    next_page_access_rule_id, page_access_rule, PageAccessRule,
};
use crate::auth::user;
use crate::module_install::sender_is_module_publisher;
use crate::pages::schemas::*;
use crate::pages::views::{database_view, next_database_view_id, DatabaseView, ViewType};
use crate::pages::{create_component_tree_page_inner, page, PageType};
use crate::types::{ActorType, Permission, Principal};
use spacetimedb::{
    client_visibility_filter, reducer, table, Filter, Identity, ReducerContext, SpacetimeType,
    Table, Timestamp,
};

#[table(accessor = google_calendar_host, public)]
pub struct GoogleCalendarHost {
    #[primary_key]
    pub id: u8,
    pub client_id: String,
    pub origin: String,
    pub public_key_jwk: String,
    pub key_id: String,
}

#[derive(SpacetimeType, Clone)]
pub struct CalendarChoice {
    pub id: String,
    pub label: String,
    pub primary: bool,
}

#[client_visibility_filter]
const CALENDAR_OWNER: Filter =
    Filter::Sql("SELECT * FROM google_calendar_connection WHERE owner = :sender");
#[table(accessor = google_calendar_connection, public)]
pub struct GoogleCalendarConnection {
    #[primary_key]
    #[auto_inc]
    pub id: u64,
    pub owner: Identity,
    pub choices: Vec<CalendarChoice>,
    pub calendar_id: String,
    pub label: String,
    pub page_id: Option<u64>,
    pub enabled: bool,
    pub status: String,
    pub last_sync_at: Option<Timestamp>,
}

// An opt-out row preserves the existing connection schema and Google grant.
// Only the owner can see it. A missing row leaves Google's permissions intact.
#[table(accessor = calendar_read_only, public)]
pub struct CalendarReadOnly {
    #[primary_key]
    pub id: u64,
    pub owner: Identity,
}
#[client_visibility_filter]
const READ_ONLY_OWNER: Filter =
    Filter::Sql("SELECT * FROM calendar_read_only WHERE owner = :sender");

#[table(accessor = google_calendar_secret)]
pub struct GoogleCalendarSecret {
    #[primary_key]
    pub id: u64,
    pub credential: String,
    pub is_code: bool,
    pub cursor: String,
    pub window: String,
    pub lease: String,
    pub until: Option<Timestamp>,
    pub fields: Vec<u64>,
}

#[table(accessor = google_calendar_event)]
pub struct GoogleCalendarEvent {
    #[primary_key]
    pub id: String,
    #[index(btree)]
    pub connection_id: u64,
    pub page_id: u64,
    pub seen: String,
    pub active: bool,
}

fn worker(ctx: &ReducerContext) -> Result<(), String> {
    if sender_is_module_publisher(ctx) {
        Ok(())
    } else {
        Err("Only the workspace worker can sync calendars".into())
    }
}
fn owned(ctx: &ReducerContext, id: u64) -> Result<GoogleCalendarConnection, String> {
    require_workspace_principal(ctx)?;
    ctx.db
        .google_calendar_connection()
        .id()
        .find(id)
        .filter(|c| c.owner == ctx.sender())
        .ok_or_else(|| "Calendar connection unavailable".into())
}
fn secret(ctx: &ReducerContext, id: u64) -> Result<GoogleCalendarSecret, String> {
    ctx.db
        .google_calendar_secret()
        .id()
        .find(id)
        .ok_or_else(|| "Calendar connection unavailable".into())
}
fn envelope(ctx: &ReducerContext, value: &str) -> Result<(), String> {
    if value.len() > 16384 {
        return Err("Credential too large".into());
    }
    let host = ctx
        .db
        .google_calendar_host()
        .id()
        .find(0)
        .ok_or("Calendar worker unavailable")?;
    let v: serde_json::Value = serde_json::from_str(value).map_err(|_| "Invalid credential")?;
    if v["v"] != 1
        || v["keyId"].as_str() != Some(&host.key_id)
        || ["key", "nonce", "ciphertext"]
            .iter()
            .any(|k| v[k].as_str().is_none_or(str::is_empty))
    {
        return Err("Invalid credential or changed worker key".into());
    }
    Ok(())
}
#[reducer]
pub fn publish_google_calendar_host(
    ctx: &ReducerContext,
    client_id: String,
    origin: String,
    public_key_jwk: String,
    key_id: String,
) -> Result<(), String> {
    worker(ctx)?;
    let old = ctx.db.google_calendar_host().id().find(0);
    if old.as_ref().is_some_and(|h| {
        h.client_id == client_id
            && h.key_id == key_id
            && h.origin == origin
            && h.public_key_jwk == public_key_jwk
    }) {
        return Ok(());
    }
    if old
        .as_ref()
        .is_some_and(|h| h.client_id != client_id || h.key_id != key_id)
        && ctx.db.google_calendar_connection().iter().next().is_some()
    {
        return Err("Disconnect calendars before changing OAuth client or encryption key".into());
    }
    let host = GoogleCalendarHost {
        id: 0,
        client_id,
        origin,
        public_key_jwk,
        key_id,
    };
    if old.is_some() {
        ctx.db.google_calendar_host().id().update(host);
    } else {
        ctx.db.google_calendar_host().insert(host);
    }
    Ok(())
}
#[reducer]
pub fn connect_google_calendar(ctx: &ReducerContext, encrypted_code: String) -> Result<(), String> {
    require_workspace_principal(ctx)?;
    if !ctx
        .db
        .user()
        .identity()
        .find(ctx.sender())
        .is_some_and(|u| u.is_authenticated)
    {
        return Err("Sign in to connect a calendar".into());
    }
    envelope(ctx, &encrypted_code)?;
    if ctx
        .db
        .google_calendar_connection()
        .iter()
        .filter(|c| c.owner == ctx.sender())
        .count()
        >= 20
    {
        return Err("Calendar connection limit reached".into());
    }
    let c = ctx
        .db
        .google_calendar_connection()
        .insert(GoogleCalendarConnection {
            id: 0,
            owner: ctx.sender(),
            choices: vec![],
            calendar_id: String::new(),
            label: String::new(),
            page_id: None,
            enabled: true,
            status: "Connecting to Google".into(),
            last_sync_at: None,
        });
    ctx.db
        .google_calendar_secret()
        .insert(GoogleCalendarSecret {
            id: c.id,
            credential: encrypted_code,
            is_code: true,
            cursor: String::new(),
            window: String::new(),
            lease: String::new(),
            until: None,
            fields: vec![],
        });
    Ok(())
}
fn leased(
    ctx: &ReducerContext,
    id: u64,
    lease: &str,
) -> Result<(GoogleCalendarConnection, GoogleCalendarSecret), String> {
    worker(ctx)?;
    let c = ctx
        .db
        .google_calendar_connection()
        .id()
        .find(id)
        .ok_or("Unknown calendar")?;
    let s = secret(ctx, id)?;
    if !c.enabled || s.lease != lease || s.until.is_none_or(|v| v <= ctx.timestamp) {
        return Err("Calendar sync lease expired".into());
    }
    if let Some(root) = c.page_id {
        if !can_write_page(ctx, root, c.owner)
            || ctx
                .db
                .page()
                .id()
                .find(root)
                .is_none_or(|p| p.deleted_at.is_some())
        {
            return Err("Calendar destination unavailable".into());
        }
    }
    Ok((c, s))
}
#[reducer]
pub fn claim_google_calendar(ctx: &ReducerContext, id: u64, lease: String) -> Result<(), String> {
    worker(ctx)?;
    let s = secret(ctx, id)?;
    if lease.is_empty() || lease.len() > 128 || s.until.is_some_and(|t| t > ctx.timestamp) {
        return Err("Calendar sync busy".into());
    }
    ctx.db
        .google_calendar_secret()
        .id()
        .update(GoogleCalendarSecret {
            lease: lease.clone(),
            until: Some(ctx.timestamp + std::time::Duration::from_secs(120)),
            ..s
        });
    leased(ctx, id, &lease)?;
    Ok(())
}
#[reducer]
pub fn save_google_calendar_grant(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
    encrypted_token: String,
) -> Result<(), String> {
    let (_, s) = leased(ctx, id, &lease)?;
    envelope(ctx, &encrypted_token)?;
    ctx.db
        .google_calendar_secret()
        .id()
        .update(GoogleCalendarSecret {
            credential: encrypted_token,
            is_code: false,
            ..s
        });
    Ok(())
}
#[reducer]
pub fn offer_google_calendars(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
    choices: Vec<CalendarChoice>,
) -> Result<(), String> {
    let (c, mut s) = leased(ctx, id, &lease)?;
    if c.page_id.is_some() || s.is_code {
        return Err("Unexpected calendar selection".into());
    }
    let status = if choices.is_empty() {
        "No readable calendars"
    } else {
        "Choose a calendar"
    };
    ctx.db
        .google_calendar_connection()
        .id()
        .update(GoogleCalendarConnection {
            choices,
            enabled: false,
            status: status.into(),
            ..c
        });
    s.until = None;
    ctx.db.google_calendar_secret().id().update(s);
    Ok(())
}

#[reducer]
pub fn select_google_calendar(
    ctx: &ReducerContext,
    id: u64,
    calendar_id: String,
) -> Result<(), String> {
    let c = owned(ctx, id)?;
    if c.page_id.is_some() {
        return Err("Calendar already selected".into());
    }
    let choice = c
        .choices
        .iter()
        .find(|x| x.id == calendar_id)
        .ok_or("Select an available calendar")?;
    let label = choice.label.clone();
    let mut s = secret(ctx, id)?;
    // Reauthorizing the same source keeps its rows, notes and sync checkpoint.
    if let Some(existing) = ctx
        .db
        .google_calendar_connection()
        .iter()
        .find(|x| x.owner == c.owner && x.calendar_id == calendar_id && x.page_id.is_some())
    {
        let mut old = secret(ctx, existing.id)?;
        old.credential = s.credential;
        old.cursor.clear();
        ctx.db.calendar_source().id().delete(existing.id);
        old.until = None;
        old.lease.clear();
        ctx.db.google_calendar_secret().id().update(old);
        ctx.db
            .google_calendar_connection()
            .id()
            .update(GoogleCalendarConnection {
                enabled: true,
                status: "Waiting for sync".into(),
                ..existing
            });
        ctx.db.google_calendar_secret().id().delete(id);
        ctx.db.google_calendar_connection().id().delete(id);
        return Ok(());
    }
    let root = create_component_tree_page_inner(
        ctx,
        None,
        PageType::Database,
        label.clone(),
        ActorType::Human,
    )?;
    ctx.db.page_access_rule().insert(PageAccessRule {
        id: next_page_access_rule_id(ctx),
        page_id: root,
        principal: Principal::WorkspaceMember(c.owner),
        permission: Permission::Write,
        granted_by: c.owner,
        granted_at: ctx.timestamp,
    });
    create_database_schema(ctx, root, label.clone())?;
    let schema = ctx
        .db
        .database_schema()
        .page_id()
        .filter(root)
        .next()
        .ok_or("Missing calendar schema")?;
    for (name, kind) in [
        ("Start", PropertyType::Date),
        ("End", PropertyType::Date),
        ("Time", PropertyType::Text),
        ("Location", PropertyType::Text),
        ("Open in Google Calendar", PropertyType::Url),
        ("Status", PropertyType::Text),
    ] {
        let p = ctx.db.property_definition().insert(PropertyDefinition {
            id: next_property_definition_id(ctx),
            schema_id: schema.id,
            name: name.into(),
            property_type: kind,
            config: "{}".into(),
            order: s.fields.len() as u32,
        });
        s.fields.push(p.id);
    }
    let config = serde_json::json!({"calendarStart":s.fields[0].to_string(),"calendarEnd":s.fields[1].to_string(),"calendarTime":s.fields[2].to_string()});
    ctx.db.database_view().insert(DatabaseView {
        id: next_database_view_id(ctx),
        page_id: root,
        name: "Calendar".into(),
        view_type: ViewType::Calendar,
        config: config.to_string(),
        is_default: true,
        owner_identity: None,
        created_by: ActorType::Human,
        created_at: ctx.timestamp,
        updated_at: ctx.timestamp,
    });
    ctx.db
        .google_calendar_connection()
        .id()
        .update(GoogleCalendarConnection {
            page_id: Some(root),
            choices: vec![],
            calendar_id,
            label,
            enabled: true,
            status: "Waiting for sync".into(),
            ..c
        });
    ctx.db.google_calendar_secret().id().update(s);
    Ok(())
}
#[reducer]
pub fn set_google_calendar_enabled(
    ctx: &ReducerContext,
    id: u64,
    enabled: bool,
) -> Result<(), String> {
    let c = owned(ctx, id)?;
    if c.page_id.is_none() || c.status == "Reconnect to Google" {
        return Err("Select or reconnect the calendar first".into());
    }
    if c.enabled == enabled {
        return Ok(());
    }
    let mut s = secret(ctx, id)?;
    s.until = None;
    s.lease.clear();
    ctx.db.google_calendar_secret().id().update(s);
    ctx.db
        .google_calendar_connection()
        .id()
        .update(GoogleCalendarConnection {
            enabled,
            status: if enabled {
                "Waiting for sync"
            } else {
                "Paused"
            }
            .into(),
            ..c
        });
    Ok(())
}

#[reducer]
pub fn set_google_calendar_read_only(
    ctx: &ReducerContext,
    id: u64,
    read_only: bool,
) -> Result<(), String> {
    let c = owned(ctx, id)?;
    if c.page_id.is_none() {
        return Err("Select a calendar first".into());
    }
    if !read_only {
        ctx.db.calendar_read_only().id().delete(id);
        return Ok(());
    }
    if ctx.db.calendar_read_only().id().find(id).is_some() {
        return Ok(());
    }
    // Let the worker finish any already accepted edit before promising that
    // this calendar is read-only. New edits check this flag in the same DB.
    if ctx
        .db
        .calendar_draft()
        .connection_id()
        .filter(id)
        .any(|draft| draft.status == "Pending")
        || ctx
            .db
            .calendar_change()
            .iter()
            .any(|change| change.connection_id == id && change.status == "Pending")
    {
        return Err("Wait for pending Google Calendar changes to sync first".into());
    }
    ctx.db
        .calendar_read_only()
        .insert(CalendarReadOnly { id, owner: c.owner });
    Ok(())
}

#[reducer]
pub fn disconnect_google_calendar(ctx: &ReducerContext, id: u64) -> Result<(), String> {
    owned(ctx, id)?;
    ctx.db.calendar_read_only().id().delete(id);
    ctx.db.calendar_source().id().delete(id);
    for d in ctx.db.calendar_draft().connection_id().filter(id) {
        ctx.db.calendar_draft().key().delete(d.key);
    }
    for slot in ctx.db.calendar_slot().connection_id().filter(id) {
        ctx.db.calendar_change().page_id().delete(slot.page_id);
        ctx.db.calendar_slot().page_id().delete(slot.page_id);
        ctx.db.calendar_occurrence().page_id().delete(slot.page_id);
        ctx.db.calendar_event_color().page_id().delete(slot.page_id);
    }
    for e in ctx.db.google_calendar_event().connection_id().filter(id) {
        ctx.db.google_calendar_event().id().delete(e.id);
    }
    ctx.db.google_calendar_secret().id().delete(id);
    ctx.db.google_calendar_connection().id().delete(id);
    Ok(())
}

#[derive(SpacetimeType)]
pub struct CalendarItem {
    pub key: String,
    pub title: String,
    pub start: u64,
    pub end: u64,
    pub time: String,
    pub location: String,
    pub link: String,
    pub removed: bool,
}

fn hide_event(
    ctx: &ReducerContext,
    c: &GoogleCalendarConnection,
    s: &GoogleCalendarSecret,
    mut e: GoogleCalendarEvent,
) -> Result<(), String> {
    if !e.active {
        return Ok(());
    }
    if ctx
        .db
        .page()
        .id()
        .find(e.page_id)
        .is_some_and(|p| p.parent_id == c.page_id && p.deleted_at.is_none())
        && can_write_page(ctx, e.page_id, c.owner)
    {
        for field in &s.fields[..2] {
            clear_property_value(ctx, e.page_id, *field)?;
        }
        set_property_value_inner(
            ctx,
            e.page_id,
            s.fields[5],
            PropertyValue::Text("Removed from calendar".into()),
            ActorType::Agent("google-calendar".into()),
        )?;
    }
    ctx.db.calendar_slot().page_id().delete(e.page_id);
    ctx.db.calendar_occurrence().page_id().delete(e.page_id);
    ctx.db.calendar_event_color().page_id().delete(e.page_id);
    ctx.db.calendar_change().page_id().delete(e.page_id);
    e.active = false;
    ctx.db.google_calendar_event().id().update(e);
    Ok(())
}

#[reducer]
pub fn apply_google_calendar_events(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
    items: Vec<CalendarItem>,
) -> Result<(), String> {
    let (c, mut s) = leased(ctx, id, &lease)?;
    let root = c.page_id.ok_or("Calendar not selected")?;
    if items.len() > 250 || s.fields.len() != 6 {
        return Err("Invalid calendar batch".into());
    }
    for i in items {
        let key = format!("{id}:{}", i.key);
        let existing = ctx.db.google_calendar_event().id().find(&key);
        if i.removed {
            if let Some(e) = existing {
                hide_event(ctx, &c, &s, e)?;
            }
            continue;
        }
        let actor = ActorType::Agent("google-calendar".into());
        let row_id = if let Some(ref e) = existing {
            let Some(mut p) = ctx.db.page().id().find(e.page_id) else {
                continue;
            };
            if p.parent_id != Some(root)
                || p.deleted_at.is_some()
                || !can_write_page(ctx, p.id, c.owner)
            {
                continue;
            }
            if p.title != i.title {
                p.title = i.title;
                p.updated_at = ctx.timestamp;
                ctx.db.page().id().update(p);
            }
            e.page_id
        } else {
            create_component_tree_page_inner(
                ctx,
                Some(root),
                PageType::Doc,
                i.title,
                actor.clone(),
            )?
        };
        let values = [
            PropertyValue::Date(i.start),
            PropertyValue::Date(i.end),
            PropertyValue::Text(i.time),
            PropertyValue::Text(i.location),
            PropertyValue::Url(i.link),
            PropertyValue::Text("Scheduled".into()),
        ];
        let previous: Vec<_> = ctx
            .db
            .page_property_value()
            .page_id()
            .filter(row_id)
            .collect();
        for (field, value) in s.fields.iter().zip(values) {
            if !previous
                .iter()
                .any(|p| p.property_definition_id == *field && p.value == value)
            {
                set_property_value_inner(ctx, row_id, *field, value, actor.clone())?;
            }
        }
        let event = GoogleCalendarEvent {
            id: key,
            connection_id: id,
            page_id: row_id,
            seen: lease.clone(),
            active: true,
        };
        if existing.is_some() {
            ctx.db.google_calendar_event().id().update(event);
        } else {
            ctx.db.google_calendar_event().insert(event);
        }
    }
    s.until = Some(ctx.timestamp + std::time::Duration::from_secs(120));
    ctx.db.google_calendar_secret().id().update(s);
    Ok(())
}
#[reducer]
pub fn finish_google_calendar(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
    cursor: String,
    window: String,
    full: bool,
) -> Result<(), String> {
    let (mut c, mut s) = leased(ctx, id, &lease)?;
    if c.page_id.is_none() || cursor.is_empty() {
        return Err("Incomplete calendar sync".into());
    }
    if full {
        for e in ctx
            .db
            .google_calendar_event()
            .connection_id()
            .filter(id)
            .filter(|e| e.active && e.seen != lease)
        {
            hide_event(ctx, &c, &s, e)?;
        }
    }
    s.cursor = cursor;
    s.window = window;
    s.until = None;
    c.last_sync_at = Some(ctx.timestamp);
    c.status = "Up to date".into();
    ctx.db.google_calendar_secret().id().update(s);
    ctx.db.google_calendar_connection().id().update(c);
    Ok(())
}
#[reducer]
pub fn fail_google_calendar(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
    reconnect: bool,
) -> Result<(), String> {
    let (mut c, mut s) = leased(ctx, id, &lease)?;
    c.enabled = !reconnect;
    c.status = if reconnect {
        "Reconnect to Google"
    } else {
        "Sync failed — retrying"
    }
    .into();
    s.until = None;
    ctx.db.google_calendar_secret().id().update(s);
    ctx.db.google_calendar_connection().id().update(c);
    Ok(())
}

#[reducer]
pub fn reset_google_calendar_cursor(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
) -> Result<(), String> {
    let (_, mut s) = leased(ctx, id, &lease)?;
    s.cursor.clear();
    s.until = None;
    ctx.db.google_calendar_secret().id().update(s);
    Ok(())
}

#[table(accessor = calendar_source, public)]
pub struct CalendarSource {
    #[primary_key]
    pub id: u64,
    pub owner: Identity,
    pub color: String,
    pub writable: bool,
    pub zone: String,
}
#[client_visibility_filter]
const SOURCE_OWNER: Filter = Filter::Sql("SELECT * FROM calendar_source WHERE owner = :sender");

#[derive(SpacetimeType, Clone)]
pub struct CalendarTiming {
    pub start_ms: u64,
    pub end_ms: u64,
    pub all_day: bool,
    pub etag: String,
    pub locked: bool,
}
#[table(accessor = calendar_slot, public)]
pub struct CalendarSlot {
    #[primary_key]
    pub page_id: u64,
    #[index(btree)]
    pub connection_id: u64,
    pub owner: Identity,
    pub event_key: String,
    pub timing: CalendarTiming,
}
#[client_visibility_filter]
const SLOT_OWNER: Filter = Filter::Sql("SELECT * FROM calendar_slot WHERE owner = :sender");

#[table(accessor = calendar_change, public)]
pub struct CalendarChange {
    #[primary_key]
    pub page_id: u64,
    pub connection_id: u64,
    pub owner: Identity,
    pub expected: String,
    pub original_start: u64,
    pub original_end: u64,
    pub saved_etag: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub status: String,
}
#[client_visibility_filter]
const CHANGE_OWNER: Filter = Filter::Sql("SELECT * FROM calendar_change WHERE owner = :sender");

fn copy_picker(ctx: &ReducerContext, id: u64, discover: bool) -> Result<u64, String> {
    let c = owned(ctx, id)?;
    let s = secret(ctx, id)?;
    if s.is_code
        || ctx
            .db
            .google_calendar_connection()
            .iter()
            .filter(|a| a.owner == c.owner)
            .count()
            >= 40
    {
        return Err("Calendar connection unavailable or limit reached".into());
    }
    let copy = ctx
        .db
        .google_calendar_connection()
        .insert(GoogleCalendarConnection {
            id: 0,
            choices: if discover { vec![] } else { c.choices },
            owner: c.owner,
            page_id: None,
            last_sync_at: None,
            enabled: discover,
            calendar_id: String::new(),
            label: String::new(),
            status: if discover {
                "Loading calendars"
            } else {
                "Choose a calendar"
            }
            .into(),
        });
    ctx.db
        .google_calendar_secret()
        .insert(GoogleCalendarSecret {
            id: copy.id,
            credential: s.credential,
            is_code: false,
            lease: String::new(),
            until: None,
            window: String::new(),
            fields: vec![],
            cursor: String::new(),
        });
    Ok(copy.id)
}
#[reducer]
pub fn browse_google_calendars(ctx: &ReducerContext, id: u64) -> Result<(), String> {
    copy_picker(ctx, id, true).map(|_| ())
}
#[reducer]
pub fn select_google_calendars(
    ctx: &ReducerContext,
    id: u64,
    calendars: Vec<String>,
) -> Result<(), String> {
    let c = owned(ctx, id)?;
    if c.page_id.is_some() || calendars.is_empty() || calendars.len() > 20 {
        return Err("Select between one and twenty calendars".into());
    }
    let mut choices = calendars.into_iter();
    let first = choices.next().unwrap();
    for calendar in choices {
        let copy = copy_picker(ctx, id, false)?;
        select_google_calendar(ctx, copy, calendar)?;
    }
    select_google_calendar(ctx, id, first)
}

#[reducer]
pub fn save_calendar_source(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
    color: String,
    writable: bool,
    zone: String,
) -> Result<(), String> {
    let (c, _) = leased(ctx, id, &lease)?;
    let source = CalendarSource {
        id,
        owner: c.owner,
        color,
        writable,
        zone,
    };
    if ctx.db.calendar_source().id().find(id).is_some() {
        ctx.db.calendar_source().id().update(source);
    } else {
        ctx.db.calendar_source().insert(source);
    }
    Ok(())
}

#[derive(SpacetimeType)]
pub struct TimedCalendarItem {
    pub item: CalendarItem,
    pub timing: CalendarTiming,
}
#[reducer]
pub fn apply_timed_calendar_events(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
    items: Vec<TimedCalendarItem>,
) -> Result<(), String> {
    let (c, _) = leased(ctx, id, &lease)?;
    let (items, timings): (Vec<_>, Vec<_>) = items
        .into_iter()
        .map(|v| {
            let key = v.item.key.clone();
            (v.item, (key, v.timing))
        })
        .unzip();
    apply_google_calendar_events(ctx, id, lease, items)?;
    for (key, timing) in timings {
        if let Some(event) = ctx
            .db
            .google_calendar_event()
            .id()
            .find(format!("{id}:{key}"))
            .filter(|e| e.active)
        {
            let slot = CalendarSlot {
                page_id: event.page_id,
                owner: c.owner,
                connection_id: id,
                event_key: key,
                timing,
            };
            if ctx
                .db
                .calendar_slot()
                .page_id()
                .find(event.page_id)
                .is_some()
            {
                ctx.db.calendar_slot().page_id().update(slot);
            } else {
                ctx.db.calendar_slot().insert(slot);
            }
        }
    }
    Ok(())
}

#[reducer]
pub fn reschedule_google_event(
    ctx: &ReducerContext,
    page_id: u64,
    expected: String,
    start_ms: u64,
    end_ms: u64,
) -> Result<(), String> {
    let slot = ctx
        .db
        .calendar_slot()
        .page_id()
        .find(page_id)
        .ok_or("Event no longer available")?;
    let c = owned(ctx, slot.connection_id)?;
    if !c.enabled
        || ctx.db.calendar_read_only().id().find(c.id).is_some()
        || slot.timing.locked
        || !ctx
            .db
            .calendar_source()
            .id()
            .find(c.id)
            .is_some_and(|s| s.writable)
        || !can_write_page(ctx, page_id, c.owner)
        || !ctx
            .db
            .page()
            .id()
            .find(page_id)
            .is_some_and(|p| p.deleted_at.is_none() && p.parent_id == c.page_id)
    {
        return Err("This event is read-only".into());
    }
    if expected.is_empty()
        || expected != slot.timing.etag
        || end_ms <= start_ms
        || end_ms > 253402300799999
        || (slot.timing.all_day && (start_ms % 86_400_000 != 0 || end_ms % 86_400_000 != 0))
    {
        return Err("Event changed or invalid time range".into());
    }
    let change = CalendarChange {
        page_id,
        connection_id: c.id,
        owner: c.owner,
        expected,
        original_start: slot.timing.start_ms,
        original_end: slot.timing.end_ms,
        saved_etag: String::new(),
        start_ms,
        end_ms,
        status: "Pending".into(),
    };
    if let Some(prev) = ctx.db.calendar_change().page_id().find(page_id) {
        if prev.status == "Pending" {
            return Err("A change is already saving".into());
        }
        ctx.db.calendar_change().page_id().update(change);
    } else {
        ctx.db.calendar_change().insert(change);
    }
    Ok(())
}

#[reducer]
pub fn finish_calendar_change(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
    page_id: u64,
    expected: String,
    status: String,
) -> Result<(), String> {
    leased(ctx, id, &lease)?;
    let mut change = ctx
        .db
        .calendar_change()
        .page_id()
        .find(page_id)
        .ok_or("Edit unavailable")?;
    if change.expected != expected
        || change.connection_id != id
        || !["Saved", "Changed in Google", "Google declined this edit"].contains(&status.as_str())
    {
        return Err("Invalid edit result".into());
    }
    if status == "Saved" {
        if let Some(slot) = ctx.db.calendar_slot().page_id().find(page_id) {
            change.saved_etag = slot.timing.etag;
        }
    }
    change.status = status;
    ctx.db.calendar_change().page_id().update(change);
    Ok(())
}

#[reducer]
pub fn move_calendar_row(
    ctx: &ReducerContext,
    page_id: u64,
    start_field: u64,
    end_field: Option<u64>,
    days: i32,
) -> Result<(), String> {
    if ctx
        .db
        .google_calendar_event()
        .iter()
        .any(|e| e.page_id == page_id)
    {
        return Err("Use the connected calendar to move this event".into());
    }
    let row = ctx.db.page().id().find(page_id).ok_or("Row unavailable")?;
    let schema = ctx
        .db
        .database_schema()
        .page_id()
        .filter(row.parent_id.ok_or("Missing database")?)
        .next()
        .ok_or("Missing schema")?;
    for field in [Some(start_field), end_field.filter(|f| *f != start_field)]
        .into_iter()
        .flatten()
    {
        let def = ctx
            .db
            .property_definition()
            .id()
            .find(field)
            .ok_or("Missing date field")?;
        if def.schema_id != schema.id || def.property_type != PropertyType::Date {
            return Err("Invalid date field".into());
        }
        if let Some(cell) = ctx
            .db
            .page_property_value()
            .page_id()
            .filter(page_id)
            .find(|c| c.property_definition_id == field)
        {
            if let PropertyValue::Date(ms) = cell.value {
                let next = ms
                    .checked_add_signed(i64::from(days) * 86400000)
                    .ok_or("Invalid date")?;
                set_property_value(ctx, page_id, field, PropertyValue::Date(next))?;
            }
        }
    }
    Ok(())
}

#[table(accessor = calendar_draft, public)]
pub struct CalendarDraft {
    #[primary_key]
    pub key: String,
    #[index(btree)]
    pub connection_id: u64,
    pub owner: Identity,
    pub title: String,
    pub start_ms: u64,
    pub end_ms: u64,
    pub all_day: bool,
    pub status: String,
}
#[client_visibility_filter]
const DRAFT_OWNER: Filter = Filter::Sql("SELECT * FROM calendar_draft WHERE owner = :sender");
#[reducer]
pub fn create_google_event(
    ctx: &ReducerContext,
    id: u64,
    key: String,
    title: String,
    start_ms: u64,
    end_ms: u64,
    all_day: bool,
) -> Result<(), String> {
    let c = owned(ctx, id)?;
    if !c.enabled
        || ctx.db.calendar_read_only().id().find(id).is_some()
        || !c.page_id.is_some_and(|p| can_write_page(ctx, p, c.owner))
        || !ctx
            .db
            .calendar_source()
            .id()
            .find(id)
            .is_some_and(|s| s.writable)
    {
        return Err("This calendar is read-only".into());
    }
    if key.len() != 32
        || !key
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        || title.trim().is_empty()
        || title.len() > 1024
        || start_ms >= end_ms
        || end_ms > 253402300799999
        || (all_day && (start_ms % 86400000 != 0 || end_ms % 86400000 != 0))
    {
        return Err("Invalid event".into());
    }
    ctx.db
        .calendar_draft()
        .try_insert(CalendarDraft {
            key,
            connection_id: id,
            owner: c.owner,
            title,
            start_ms,
            end_ms,
            all_day,
            status: "Pending".into(),
        })
        .map_err(|_| "Event already submitted")?;
    Ok(())
}
#[reducer]
pub fn finish_calendar_draft(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
    key: String,
    saved: bool,
) -> Result<(), String> {
    leased(ctx, id, &lease)?;
    let mut draft = ctx
        .db
        .calendar_draft()
        .key()
        .find(&key)
        .ok_or("Draft unavailable")?;
    if draft.connection_id != id {
        return Err("Invalid source".into());
    }
    if saved {
        ctx.db.calendar_draft().key().delete(key);
    } else {
        draft.status = "Google declined this event".into();
        ctx.db.calendar_draft().key().update(draft);
    }
    Ok(())
}

// A sparse override on an imported row. Keep existing slot and occurrence
// schemas intact so old clients can still read events during an upgrade.
#[table(accessor = calendar_event_color, public)]
pub struct CalendarEventColor {
    #[primary_key]
    pub page_id: u64,
    pub owner: Identity,
    pub color: String,
}
#[client_visibility_filter]
const EVENT_COLOR_OWNER: Filter =
    Filter::Sql("SELECT * FROM calendar_event_color WHERE owner = :sender");

#[derive(SpacetimeType)]
pub struct ColoredCalendarItem {
    pub event: IdentifiedCalendarItem,
    // Empty means the event inherits its calendar's color.
    pub color: String,
}

#[reducer]
pub fn apply_colored_calendar_events(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
    items: Vec<ColoredCalendarItem>,
) -> Result<(), String> {
    let (connection, _) = leased(ctx, id, &lease)?;
    let (events, colors): (Vec<_>, Vec<_>) = items
        .into_iter()
        .map(|v| {
            let key = v.event.item.key.clone();
            (v.event, (key, v.color))
        })
        .unzip();
    // Resolve the row from the same connection and commit its color in the
    // same transaction, including on a color-only incremental update.
    apply_identified_calendar_events(ctx, id, lease, events)?;
    for (key, color) in colors {
        let Some(event) = ctx
            .db
            .google_calendar_event()
            .id()
            .find(format!("{id}:{key}"))
            .filter(|e| e.active)
        else {
            continue;
        };
        let table = ctx.db.calendar_event_color();
        if color.is_empty() {
            table.page_id().delete(event.page_id);
            continue;
        }
        if color.len() != 7 || !color.starts_with('#') || !color[1..].bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Invalid event color".into());
        }
        let row = CalendarEventColor {
            page_id: event.page_id,
            owner: connection.owner,
            color,
        };
        if let Some(old) = table.page_id().find(row.page_id) {
            if old.color != row.color {
                table.page_id().update(row);
            }
        } else {
            table.insert(row);
        }
    }
    Ok(())
}

#[table(accessor = calendar_occurrence, public)]
pub struct CalendarOccurrence {
    #[primary_key]
    pub page_id: u64,
    pub owner: Identity,
    pub occurrence_key: String,
}
#[client_visibility_filter]
const OCCURRENCE_OWNER: Filter =
    Filter::Sql("SELECT * FROM calendar_occurrence WHERE owner = :sender");

#[derive(SpacetimeType)]
pub struct IdentifiedCalendarItem {
    pub item: CalendarItem,
    pub timing: CalendarTiming,
    pub occurrence_key: String,
}

#[reducer]
pub fn apply_identified_calendar_events(
    ctx: &ReducerContext,
    id: u64,
    lease: String,
    items: Vec<IdentifiedCalendarItem>,
) -> Result<(), String> {
    let (connection, _) = leased(ctx, id, &lease)?;
    let (events, keys): (Vec<_>, Vec<_>) = items
        .into_iter()
        .map(|v| {
            let pair = (v.item.key.clone(), v.occurrence_key);
            (
                TimedCalendarItem {
                    item: v.item,
                    timing: v.timing,
                },
                pair,
            )
        })
        .unzip();
    apply_timed_calendar_events(ctx, id, lease, events)?;
    for (key, occurrence_key) in keys {
        if let Some(event) = ctx
            .db
            .google_calendar_event()
            .id()
            .find(format!("{id}:{key}"))
            .filter(|e| e.active)
        {
            let occurrence = CalendarOccurrence {
                page_id: event.page_id,
                owner: connection.owner,
                occurrence_key,
            };
            if let Some(old) = ctx.db.calendar_occurrence().page_id().find(event.page_id) {
                if old.occurrence_key != occurrence.occurrence_key {
                    ctx.db.calendar_occurrence().page_id().update(occurrence);
                }
            } else {
                ctx.db.calendar_occurrence().insert(occurrence);
            }
        }
    }
    Ok(())
}

/// Combined views reference source databases. They do not hold copies of events or credentials.
#[reducer]
pub fn create_combined_calendar_view(
    ctx: &ReducerContext,
    title: String,
    source_pages: Vec<u64>,
    request_key: String,
) -> Result<(), String> {
    require_workspace_principal(ctx)?;
    let owner = ctx.sender();
    let title = title.trim();
    if title.is_empty() || title.len() > 512 || request_key.len() != 36 {
        return Err("Enter a calendar view name".into());
    }
    let mut selected = source_pages;
    selected.sort_unstable();
    selected.dedup();
    if selected.is_empty() {
        return Err("Choose a source calendar".into());
    }
    for id in &selected {
        if !ctx
            .db
            .google_calendar_connection()
            .iter()
            .any(|c| c.owner == owner && c.page_id == Some(*id))
            || !ctx
                .db
                .page()
                .id()
                .find(*id)
                .is_some_and(|p| p.deleted_at.is_none())
            || !crate::access_control::helpers::can_read_page(ctx, *id, owner)
        {
            return Err("Source calendar unavailable".into());
        }
    }
    let root = create_component_tree_page_inner(
        ctx,
        None,
        PageType::Database,
        title.into(),
        ActorType::Human,
    )?;
    ctx.db.page_access_rule().insert(PageAccessRule {
        id: next_page_access_rule_id(ctx),
        page_id: root,
        principal: Principal::WorkspaceMember(owner),
        permission: Permission::Write,
        granted_by: owner,
        granted_at: ctx.timestamp,
    });
    create_database_schema(ctx, root, title.into())?;
    let config = serde_json::json!({"calendarSources":selected.iter().map(u64::to_string).collect::<Vec<_>>(),"calendarCreation":request_key});
    ctx.db.database_view().insert(DatabaseView {
        id: next_database_view_id(ctx),
        page_id: root,
        name: "Calendar".into(),
        view_type: ViewType::Calendar,
        config: config.to_string(),
        is_default: true,
        owner_identity: None,
        created_by: ActorType::Human,
        created_at: ctx.timestamp,
        updated_at: ctx.timestamp,
    });
    Ok(())
}
