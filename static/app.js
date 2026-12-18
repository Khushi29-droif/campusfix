"use strict";

const $ = id => document.getElementById(id);

const pages = [
  "overview",
  "complaints",
  "analytics",
  "settings",
  "deployment"
];

const flagNames = [
  "highlight_high_priority",
  "show_analytics",
  "department_assignment",
  "resolution_notes",
  "overdue_tracking",
  "csv_export",
  "urgent_first",
  "department_performance"
];

let complaints = [];
let site = null;
let departments = [];
let currentPage = 1;
let watcher = null;
let saving = false;

const pageSize = 8;

// ======================================================
// GENERAL UTILITIES
// ======================================================

function el(tag, text, cls) {
  const node = document.createElement(tag);

  if (text !== undefined) {
    node.textContent = text;
  }

  if (cls) {
    node.className = cls;
  }

  return node;
}

function set(id, value) {
  if ($(id)) {
    $(id).textContent = value;
  }
}

function message(value, error = false) {
  set("message", value);

  $("message").className = error
    ? "error"
    : "success";
}

// ======================================================
// DASHBOARD NAVIGATION
// ======================================================

function navigate() {
  const name = location.hash.slice(1);

  const active = pages.includes(name)
    ? name
    : "overview";

  for (const p of pages) {
    $(p).hidden = p !== active;
  }

  document.querySelectorAll("[data-nav]").forEach(link => {
    const selected = link.hash === "#" + active;

    link.classList.toggle("active", selected);

    if (selected) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  });
}

window.addEventListener("hashchange", navigate);

navigate();

// ======================================================
// SECURE API COMMUNICATION
// ======================================================

async function api(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();

  const headers = new Headers(options.headers || {});

  if (!["GET", "HEAD"].includes(method)) {
    headers.set(
      "X-CSRF-Token",
      document.querySelector('meta[name="csrf-token"]').content
    );
  }

  const response = await fetch(path, {
    ...options,
    headers,
    cache: "no-store"
  });

  let data = {};

  try {
    data = await response.json();
  } catch (_) {}

  if (response.status === 401 && path !== "/api/deploy") {
    location.assign("/");
    throw Error("Sign in again.");
  }

  if (!response.ok) {
    throw Error(
      data.error || "Request failed (" + response.status + ")"
    );
  }

  return data;
}

// ======================================================
// CUSTOM PRIORITIES AND WORKFLOW
// ======================================================

function priorityNames() {
  return site.priority_levels.map(tier => tier.name);
}

function rank(row) {
  return priorityNames().indexOf(row.priority);
}

function urgent(row) {
  return (
    row.status !== "Resolved" &&
    rank(row) >= priorityNames().indexOf("High")
  );
}

function statusChoices(row) {
  const stages = site.workflow;

  // Preserve the original workflow behavior.
  if (
    stages.join("|") === "Pending|In progress|Resolved"
  ) {
    return stages;
  }

  // Custom workflows permit adjacent-stage transitions.
  const index = stages.indexOf(row.status);

  return index < 0
    ? [row.status]
    : stages.slice(Math.max(0, index - 1), index + 2);
}

function timestamp(row) {
  return Date.parse(
    String(row.created_at).replace(" ", "T") + "Z"
  );
}

function overdue(row) {
  return (
    site.overdue_tracking &&
    row.status !== "Resolved" &&
    Date.now() > Date.parse(row.deadline_at)
  );
}

function fillOptions(select, values) {
  const previous = select.value;
  const first = select.options[0];

  select.replaceChildren(first);

  for (const value of values) {
    const option = el("option", value);

    option.value = value;

    select.append(option);
  }

  if (values.includes(previous)) {
    select.value = previous;
  }
}

// ======================================================
// OVERVIEW DASHBOARD
// ======================================================

function overview() {
  const resolved = complaints.filter(
    x => x.status === "Resolved"
  ).length;

  set("total", complaints.length);

  set(
    "pending",
    complaints.filter(x => x.status === "Pending").length
  );

  set(
    "progress",
    complaints.filter(
      x => !["Pending", "Resolved"].includes(x.status)
    ).length
  );

  set("resolved", resolved);

  const rate = complaints.length
    ? Math.round(100 * resolved / complaints.length)
    : 0;

  set("resolution-rate", rate + "%");

  $("resolution-bar").value = rate;

  set(
    "overdue-count",
    site.overdue_tracking
      ? complaints.filter(overdue).length
      : "Disabled"
  );

  set(
    "demo-count",
    complaints.filter(x => x.is_demo).length
  );

  const list = complaints
    .filter(urgent)
    .sort((a, b) => timestamp(a) - timestamp(b));

  set("urgent-count", list.length);

  const queue = $("urgent-list");

  queue.replaceChildren();

  for (const row of list.slice(0, 5)) {
    const item = el("div", undefined, "urgent-row");

    item.append(
      el("strong", row.title),
      el(
        "small",
        "#" + row.id +
        " · " + row.location +
        " · " + row.status
      )
    );

    queue.append(item);
  }

  if (!list.length) {
    queue.append(
      el(
        "p",
        "No unresolved high-priority complaints.",
        "muted"
      )
    );
  }
}

// ======================================================
// ANALYTICS
// ======================================================

function chart(container, entries, max) {
  if (!container) return;

  container.replaceChildren();

  for (const [name, count, value] of entries) {
    const row = el("div", undefined, "analytics-row");
    const bar = el("progress");

    bar.max = Math.max(max, 1);
    bar.value = count;

    bar.setAttribute(
      "aria-label",
      name + " " + value
    );

    row.append(
      el("span", name),
      bar,
      el("strong", value)
    );

    container.append(row);
  }
}

function analytics() {
  const categories = [
    ...new Set([
      ...site.categories,
      ...complaints.map(x => x.category)
    ])
  ];

  const counts = categories.map(category => {
    const count = complaints.filter(
      x => x.category === category
    ).length;

    return [category, count, String(count)];
  });

  chart(
    $("analytics-rows"),
    counts,
    Math.max(...counts.map(x => x[1]), 1)
  );

  const teams = departments.map(department => {
    const rows = complaints.filter(
      x => x.department === department
    );

    const resolved = rows.filter(
      x => x.status === "Resolved"
    ).length;

    return [
      department,
      rows.length
        ? Math.round(resolved / rows.length * 100)
        : 0,
      resolved + "/" + rows.length
    ];
  });

  chart($("department-rows"), teams, 100);
}

// ======================================================
// UPDATE COMPLAINTS
// ======================================================

async function saveField(row, field, value, control) {
  if (saving) return;

  saving = true;

  const controls = [
    ...$("complaint-list").querySelectorAll(
      "select,textarea,button"
    )
  ];

  controls.forEach(item => item.disabled = true);

  try {
    const updated = await api(
      "/api/complaints/" + row.id,
      {
        method: "PATCH",

        headers: {
          "Content-Type": "application/json"
        },

        body: JSON.stringify({
          [field]: value
        })
      }
    );

    const index = complaints.findIndex(
      x => x.id === row.id
    );

    if (index !== -1) {
      complaints[index] = updated;
    }

    message("Complaint #" + row.id + " updated.");

    render();

  } catch (error) {
    message(error.message, true);

    if (control && control.tagName === "SELECT") {
      control.value = row[field];
    }

  } finally {
    saving = false;

    controls.forEach(item => item.disabled = false);
  }
}

function control(row, field, name, choices) {
  const label = el("label", name);
  const select = el("select");

  for (const value of choices) {
    const option = el("option", value);

    option.value = value;

    select.append(option);
  }

  select.value = row[field];

  select.addEventListener("change", () => {
    saveField(
      row,
      field,
      select.value,
      select
    );
  });

  label.append(select);

  return label;
}

// ======================================================
// COMPLAINT CARDS
// ======================================================

function complaintCard(row) {
  const card = el(
    "article",
    undefined,
    "issue" +
    (
      site.highlight_high_priority && urgent(row)
        ? " urgent-issue"
        : ""
    )
  );

  const head = el("div", undefined, "issue-heading");
  const text = el("div");
  const tags = el("div", undefined, "tags");

  text.append(
    el(
      "small",
      "CF-" + String(row.id).padStart(3, "0")
    ),

    el("h3", row.title)
  );

  const priorityClass =
    rank(row) >= priorityNames().indexOf("High")
      ? "high"
      : rank(row) >= priorityNames().indexOf("Medium")
        ? "medium"
        : "low";

  tags.append(
    el(
      "span",
      row.priority + " priority",
      "pill " + priorityClass
    ),

    el(
      "span",
      row.status,
      "pill " +
        (row.status === "Resolved" ? "resolved" : "")
    )
  );

  if (overdue(row)) {
    tags.append(
      el("span", "Overdue", "pill overdue")
    );
  }

  if (row.is_demo) {
    tags.append(
      el("span", "Demo", "pill demo")
    );
  }

  head.append(text, tags);

  const meta = el(
    "p",
    row.location +
      " · " + row.category +
      " · " + row.department,
    "muted"
  );

  const description = el("p", row.description);

  const controls = el(
    "div",
    undefined,
    "controls"
  );

  controls.append(
    control(
      row,
      "status",
      "Status",
      statusChoices(row)
    ),

    control(
      row,
      "priority",
      "Priority",
      priorityNames()
    ),

    control(
      row,
      "category",
      "Category",
      [...new Set([...site.categories, row.category])]
    )
  );

  // Automatic department routing.
  if (site.department_assignment) {
    const dept = control(
      row,
      "department",
      "Department",
      departments
    );

    const route = site.department_routes[row.category];

    if (route && route !== row.department) {
      const apply = el(
        "button",
        "Apply routing: " + route,
        "link-button"
      );

      apply.type = "button";

      apply.addEventListener("click", () => {
        saveField(
          row,
          "department",
          route,
          apply
        );
      });

      dept.append(apply);
    }

    controls.append(dept);
  }

  card.append(
    head,

    meta,

    description,

    el(
      "small",
      "Received " + row.created_at + " UTC"
    ),

    controls
  );

  // Display priority-specific resolution deadline.
  if (
    site.overdue_tracking &&
    row.status !== "Resolved"
  ) {
    const due = new Date(row.deadline_at);

    const hours = Math.ceil(
      (due.getTime() - Date.now()) / 3600000
    );

    card.append(
      el(
        "p",

        "Resolution deadline: " +
          due.toLocaleString() +
          " · " +
          (
            hours <= 0
              ? "Overdue"
              : hours + "h remaining"
          ),

        "deadline"
      )
    );
  }

  // Resolution notes.
  if (site.resolution_notes) {
    const notes = el(
      "label",
      "Resolution notes",
      "notes"
    );

    const input = el("textarea");

    const button = el(
      "button",
      "Save notes",
      "secondary"
    );

    input.value = row.resolution_notes || "";
    input.rows = 2;
    input.maxLength = 1000;

    button.type = "button";

    button.addEventListener("click", () => {
      saveField(
        row,
        "resolution_notes",
        input.value,
        button
      );
    });

    notes.append(input, button);

    card.append(notes);
  }

  return card;
}

// ======================================================
// SEARCH, FILTERS AND SORTING
// ======================================================

function filtered() {
  const q = $("search").value.trim().toLowerCase();

  const fields = [
    "status",
    "category",
    "priority",
    "department",
    "location"
  ];

  const rows = complaints.filter(row => {
    const text = [
      row.id,
      row.title,
      row.description,
      row.location,
      row.category,
      row.department
    ].join(" ").toLowerCase();

    return (
      (!q || text.includes(q)) &&

      fields.every(field =>
        !$(field + "-filter").value ||
        row[field] === $(field + "-filter").value
      ) &&

      (!$("overdue-filter")?.checked || overdue(row))
    );
  });

  const sort = $("sort").value;

  rows.sort((a, b) => {
    if (sort === "oldest") {
      return (
        timestamp(a) - timestamp(b) ||
        a.id - b.id
      );
    }

    if (sort === "urgent") {
      const sortRank = row =>
        row.status === "Resolved" ? -1 : rank(row);

      return (
        sortRank(b) - sortRank(a) ||

        Number(overdue(b)) -
        Number(overdue(a)) ||

        timestamp(a) - timestamp(b) ||

        a.id - b.id
      );
    }

    return (
      timestamp(b) - timestamp(a) ||
      b.id - a.id
    );
  });

  return rows;
}

// ======================================================
// RENDER DASHBOARD
// ======================================================

function render() {
  if (!site) return;

  overview();
  analytics();

  fillOptions(
    $("location-filter"),

    [
      ...new Set(
        complaints.map(x => x.location)
      )
    ].sort()
  );

  fillOptions(
    $("category-filter"),

    [
      ...new Set([
        ...site.categories,
        ...complaints.map(x => x.category)
      ])
    ]
  );

  const rows = filtered();

  const totalPages = Math.max(
    1,
    Math.ceil(rows.length / pageSize)
  );

  currentPage = Math.min(
    currentPage,
    totalPages
  );

  const list = $("complaint-list");

  list.replaceChildren();

  for (
    const row of rows.slice(
      (currentPage - 1) * pageSize,
      currentPage * pageSize
    )
  ) {
    list.append(complaintCard(row));
  }

  if (!rows.length) {
    list.append(
      el(
        "p",
        "No matching complaints.",
        "empty"
      )
    );
  }

  set(
    "result-count",
    rows.length + " matching complaints"
  );

  set(
    "page-count",
    "Page " + currentPage + " of " + totalPages
  );

  $("previous").disabled = currentPage <= 1;

  $("next").disabled = currentPage >= totalPages;
}

// ======================================================
// LOAD APPLICATION DATA
// ======================================================

async function load() {
  try {
    const [config, rows] = await Promise.all([
      api("/api/site"),
      api("/api/complaints")
    ]);

    site = config.site;
    departments = config.departments;
    complaints = rows;

    if (!draft) {
      initRules();
    }

    render();

  } catch (error) {
    message(error.message, true);
  }
}

for (
  const id of [
    "search",
    "status-filter",
    "category-filter",
    "priority-filter",
    "department-filter",
    "location-filter",
    "sort",
    "overdue-filter"
  ]
) {
  $(id)?.addEventListener(
    id === "search" ? "input" : "change",

    () => {
      currentPage = 1;
      render();
    }
  );
}

$("clear-filters").addEventListener("click", () => {
  for (
    const id of [
      "search",
      "status-filter",
      "category-filter",
      "priority-filter",
      "department-filter",
      "location-filter"
    ]
  ) {
    $(id).value = "";
  }

  if ($("overdue-filter")) {
    $("overdue-filter").checked = false;
  }

  $("sort").value = site?.urgent_first
    ? "urgent"
    : "newest";

  currentPage = 1;

  render();
});

$("previous").addEventListener("click", () => {
  currentPage--;
  render();
});

$("next").addEventListener("click", () => {
  currentPage++;
  render();
});

$("refresh").addEventListener("click", load);

// ======================================================
// ADVANCED FEATURE SETTINGS
// ======================================================

const form = $("deployment-form");

const submit = form.querySelector(
  "button[type=submit]"
);

let draft = null;

function ruleMessage(text, error = false) {
  set("rule-message", text);

  $("rule-message").className = error
    ? "error"
    : "success";
}

function initRules() {
  draft = {
    workflow: [...site.workflow],

    priority_levels: site.priority_levels.map(
      tier => ({ ...tier })
    ),

    departments: [...site.departments],

    department_routes: {
      ...site.department_routes
    }
  };

  renderRules();

  submit.disabled = false;
}

function button(label, action, disabled = false) {
  const b = el(
    "button",
    label,
    "secondary rule-button"
  );

  b.type = "button";

  b.disabled = disabled;

  b.addEventListener("click", action);

  return b;
}

function move(list, index, delta) {
  const other = index + delta;

  if (
    other < 0 ||
    other >= list.length
  ) {
    return;
  }

  [list[index], list[other]] = [
    list[other],
    list[index]
  ];

  renderRules();
}

// ======================================================
// FEATURE 1: CUSTOM WORKFLOW DESIGNER
// ======================================================

function renderRules() {
  const stages = $("workflow-editor");

  stages.replaceChildren();

  draft.workflow.forEach((name, i) => {
    const row = el("div", undefined, "rule-row");

    const title = el(
      "strong",
      (i + 1) + ". " + name
    );

    const actions = el(
      "div",
      undefined,
      "rule-actions"
    );

    const last = draft.workflow.length - 1;

    actions.append(
      button(
        "↑",

        () => move(draft.workflow, i, -1),

        i <= 1 || i === last
      ),

      button(
        "↓",

        () => move(draft.workflow, i, 1),

        i === 0 || i >= last - 1
      )
    );

    // Allow removal of newly created draft stages only.
    if (!site.workflow.includes(name)) {
      actions.append(
        button("Remove", () => {
          draft.workflow.splice(i, 1);
          renderRules();
        })
      );
    }

    row.append(title, actions);

    stages.append(row);
  });

  // ====================================================
  // FEATURE 2: CUSTOM PRIORITY AND DEADLINE RULES
  // ====================================================

  const tiers = $("priority-editor");

  tiers.replaceChildren();

  draft.priority_levels.forEach((tier, i) => {
    const row = el(
      "div",
      undefined,
      "rule-row priority-rule"
    );

    const label = el(
      "label",
      "Deadline (hours)"
    );

    const hours = el("input");

    hours.type = "number";
    hours.min = 1;
    hours.max = 720;
    hours.step = 1;
    hours.required = true;
    hours.value = tier.hours;

    hours.addEventListener("input", () => {
      tier.hours = hours.value === ""
        ? null
        : Number(hours.value);
    });

    label.append(hours);

    const actions = el(
      "div",
      undefined,
      "rule-actions"
    );

    actions.append(
      button(
        "↑",

        () => move(
          draft.priority_levels,
          i,
          -1
        ),

        i === 0
      ),

      button(
        "↓",

        () => move(
          draft.priority_levels,
          i,
          1
        ),

        i === draft.priority_levels.length - 1
      )
    );

    if (
      !site.priority_levels.some(
        t => t.name === tier.name
      )
    ) {
      actions.append(
        button("Remove", () => {
          draft.priority_levels.splice(i, 1);
          renderRules();
        })
      );
    }

    row.append(
      el("strong", (i + 1) + ". " + tier.name),

      label,

      actions
    );

    tiers.append(row);
  });

  // ====================================================
  // FEATURE 3: DEPARTMENT ROUTING MATRIX
  // ====================================================

  set(
    "team-list",
    "Configured teams: " +
      draft.departments.join(", ")
  );

  const routing = $("routing-editor");

  routing.replaceChildren();

  for (const category of site.categories) {
    const row = el(
      "label",
      undefined,
      "rule-row route-rule"
    );

    const select = el("select");

    for (const team of draft.departments) {
      const option = el("option", team);

      option.value = team;

      select.append(option);
    }

    select.value =
      draft.department_routes[category] ||
      "Unassigned";

    select.addEventListener("change", () => {
      draft.department_routes[category] =
        select.value;
    });

    row.append(
      el("strong", category),
      select
    );

    routing.append(row);
  }

  const newTeam = $("new-category-team");

  const previous = newTeam.value;

  newTeam.replaceChildren();

  for (const team of draft.departments) {
    const option = el("option", team);

    option.value = team;

    newTeam.append(option);
  }

  newTeam.value = draft.departments.includes(previous)
    ? previous
    : "Unassigned";
}

// ======================================================
// ADD NEW WORKFLOW, PRIORITY AND DEPARTMENT
// ======================================================

function addName(inputId, list, limit, insert) {
  if (!draft) return;

  const input = $(inputId);

  const name = input.value.trim();

  if (
    !name ||

    name.length > 40 ||

    list.some(
      n => n.toLowerCase() === name.toLowerCase()
    ) ||

    list.length >= limit
  ) {
    ruleMessage(
      "Enter a unique name of 1–40 characters, within the configured limit.",

      true
    );

    return;
  }

  insert(name);

  input.value = "";

  ruleMessage(
    "Draft updated. Save & deploy to activate it."
  );

  renderRules();
}

$("add-stage").addEventListener("click", () => {
  if (draft) {
    addName(
      "new-stage",

      draft.workflow,

      12,

      name => draft.workflow.splice(
        draft.workflow.length - 1,
        0,
        name
      )
    );
  }
});

$("add-priority").addEventListener("click", () => {
  if (draft) {
    addName(
      "new-priority",

      draft.priority_levels.map(
        tier => tier.name
      ),

      10,

      name => draft.priority_levels.push({
        name,

        hours: draft.priority_levels.at(-1).hours
      })
    );
  }
});

$("add-department").addEventListener("click", () => {
  if (draft) {
    addName(
      "new-department",

      draft.departments,

      24,

      name => draft.departments.push(name)
    );
  }
});

// ======================================================
// DEPLOYMENT CENTRE
// ======================================================

function releaseMessage(text, error = false) {
  set("deploy-message", text);

  $("deploy-message").className = error
    ? "error"
    : "success";

  set("release-state", text);
}

function recordCommit(commit) {
  set(
    "release-commit",
    commit.slice(0, 12)
  );

  $("commit-link").href =
    "https://github.com/Khushi29-droif/campusfix/commit/" +
    commit;

  $("commit-link").hidden = false;
}

function stopWatching() {
  if (watcher !== null) {
    clearInterval(watcher);
  }

  watcher = null;
}

// ======================================================
// APPLICATION HEALTH MONITORING
// ======================================================

async function health() {
  try {
    const result = await api("/health");

    if (result.status !== "ok") {
      throw Error("Unhealthy");
    }

    set("health", "● System online");

    $("health").className = "health";

    set("release-health", "Healthy");

    set("release-version", result.version);

    if (
      watcher === null &&

      String(result.version) !==
        $("app-version").textContent.trim()
    ) {
      location.reload();
    }

  } catch (_) {
    set("health", "● Service unavailable");

    $("health").className = "health offline";

    set("release-health", "Unavailable");
  }
}

// ======================================================
// MONITOR JENKINS DEPLOYMENT
// ======================================================

function watch(commit) {
  stopWatching();

  const start = Date.now();

  let checking = false;

  watcher = setInterval(async () => {
    if (
      Date.now() - start > 15 * 60 * 1000
    ) {
      stopWatching();

      submit.disabled = false;

      releaseMessage(
        "Not confirmed after 15 minutes. Check Jenkins before retrying.",

        true
      );

      return;
    }

    if (checking) return;

    checking = true;

    try {
      const h = await api("/health");

      const version = String(
        h.version || ""
      ).toLowerCase();

      if (
        h.status === "ok" &&

        /^[a-f0-9]{7,40}$/.test(version) &&

        commit.toLowerCase().startsWith(version)
      ) {
        stopWatching();

        releaseMessage(
          "New release is healthy. Sign in again after reload."
        );

        location.reload();
      }

    } catch (_) {
      // Temporary unavailability is expected
      // while replacing the Docker container.

    } finally {
      checking = false;
    }

  }, 5000);
}

// ======================================================
// SAVE SETTINGS AND TRIGGER CI/CD PIPELINE
// ======================================================

form.addEventListener("submit", async event => {
  event.preventDefault();

  if (!draft) return;

  submit.disabled = true;

  releaseMessage(
    "Submitting configuration to GitHub…"
  );

  const fields = form.elements;

  const payload = {
    admin_key: fields.admin_key.value,

    name: fields.name.value,

    theme: fields.theme.value,

    announcement: fields.announcement.value,

    new_category: fields.new_category.value,

    overdue_hours: Number(
      fields.overdue_hours.value
    ),

    // Custom workflow configuration.
    workflow: draft.workflow,

    // Priority-specific resolution deadlines.
    priority_levels: draft.priority_levels,

    // Department configuration.
    departments: draft.departments,

    // Automatic routing rules.
    department_routes: {
      ...draft.department_routes
    }
  };

  if (payload.new_category.trim()) {
    payload.department_routes[
      payload.new_category.trim()
    ] = $("new-category-team").value;
  }

  for (const field of flagNames) {
    payload[field] = fields[field].checked;
  }

  try {
    const result = await api(
      "/api/deploy",

      {
        method: "POST",

        headers: {
          "Content-Type": "application/json"
        },

        body: JSON.stringify(payload)
      }
    );

    if (result.status === "unchanged") {
      releaseMessage(result.message);

      submit.disabled = false;

      return;
    }

    if (
      result.status !== "committed" ||

      !(/^[a-f0-9]{40}$/i.test(result.commit))
    ) {
      throw Error(
        "Unexpected deployment response; check GitHub."
      );
    }

    recordCommit(result.commit);

    try {
      sessionStorage.setItem(
        "campusfix-requested-release",
        result.commit
      );

    } catch (_) {}

    releaseMessage(
      "Committed to GitHub. Waiting for Jenkins and container deployment."
    );

    watch(result.commit);

    location.hash = "deployment";

  } catch (error) {
    releaseMessage(error.message, true);

    submit.disabled = false;

  } finally {
    fields.admin_key.value = "";

    payload.admin_key = "";
  }
});

// ======================================================
// RESTORE PREVIOUS DEPLOYMENT INFORMATION
// ======================================================

try {
  const commit = sessionStorage.getItem(
    "campusfix-requested-release"
  );

  if (
    commit &&
    /^[a-f0-9]{40}$/i.test(commit)
  ) {
    recordCommit(commit);

    const version = $("app-version")
      .textContent
      .trim()
      .toLowerCase();

    if (
      /^[a-f0-9]{7,40}$/.test(version) &&

      commit.toLowerCase().startsWith(version)
    ) {
      releaseMessage(
        "Requested release is running."
      );

    } else {
      releaseMessage(
        "Previous request recorded. Check Jenkins for its outcome."
      );
    }
  }

} catch (_) {}

// ======================================================
// INITIALIZE APPLICATION
// ======================================================

load();

health();

setInterval(health, 15000);