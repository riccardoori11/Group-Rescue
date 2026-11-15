# Native collection adapters — contract v3 policy

This extends contract v2 without weakening context, URL or resource validation.
Window records may occur under windows or _closedWindows; collection location
alone does not prove an original window was open. Use unknown lifecycle for both
unless a later evidenced rule is explicitly approved.

Support the five researched collections independently: savedGroups,
windows.groups, _closedWindows.groups, windows.closedGroups and
_closedWindows.closedGroups. Saved and closed-group wrapped tabs use their
actual wrapper paths; direct window tabs associate with metadata by exact,
nonempty string groupId within the same window. No coercion across ID types,
no cross-window association, no URL/ID deduplication across collections.

## Keys and order

A serialized group keeps its actual collection occurrence path as key and
provenance.sourcePath. A direct window tab keeps its actual tabs[t] sourcePath
and original zero-based window ordinal; its import-local key is
`${groupPath}::${tabPath}`. Wrapped tab keys remain their actual wrapper paths.
Current history, invalid contexts, duplicates and unsupported URLs follow the
same rules for every adapter. Preserve source order and visible invalid records.

Hydrated group records can contain embedded wrapped tabs under either windows
or _closedWindows, as evidenced by native closed-window serialization transitions.
If both matching direct window tabs and nonempty embedded tabs exist, keep them
as separate candidates rather than concatenate or assume equality. The direct
candidate keeps groupPath as key; the wrapped candidate uses groupPath::wrapped.
Both retain the actual groupPath provenance and explicit alternate-source
diagnostics. Wrapped-only candidates keep the ordinary groupPath key. A malformed
embedded source is diagnosed; never substitute a convenient direct URL through
an invalid wrapped state.

## Missing or conflicting group definitions

Never choose the first or last duplicate group definition silently. For an exact
valid group reference with missing or ambiguous metadata, produce one inferred
group per reference within that window, containing each associated source tab
once. Add provenance.inferred=true, windowOrdinal and the appropriate association
collection (windows.groups or _closedWindows.groups); sourcePath is the real
window.tabs array. A tab-bearing inferred group's structural key is
`${firstAssociatedTabPath}::inferred-group`; its tab keys qualify that group key
and retain exact actual tab sourcePaths. Do not put raw IDs/URLs into generated
keys, titles or diagnostics. Preserve a valid sourceGroupId as data.

Use an application-authored fallback title and omit unsupported/conflicting
metadata. Emit explicit diagnostics for conflicting definition paths and orphan
reference occurrences. Those diagnostics account for definitions consolidated
into the inferred candidate; this is an explicit ambiguity fallback, not proven
equivalence or silent deduplication. If duplicate definitions have no associated
tabs, keep diagnosed serialized candidates rather than invent an array member.
Malformed/non-string/empty references are diagnosed individually; do not coerce
or infer that arbitrary values identify the same group. Ungrouped tabs remain
outside recovery groups.

The UI labels inferred records as recovered without reliable group details, so
users can distinguish supported serialized metadata from a repair. Status is
partial for repaired/malformed associations, even if every current URL is usable.
Valid siblings survive. Known but damaged-only data must not become an ordinary
empty success; unknown whole layouts remain unsupported.

## Resource and work controls

Keep existing scanner input counts once per serialized candidate. Separately,
maxGroups caps all emitted groups and maxTabs caps all emitted tab occurrences,
including inferred or ambiguous candidates. Check those independent counters
BEFORE allocating/normalizing the next output record. Do not multiply tab copies
for duplicate metadata definitions. Joins should index group references once per
window rather than scanning all tabs for every definition.

Inferred groups do not consume invented serialized input candidates, but they
consume output capacity. Global diagnostic, JSON member/value, window, history,
depth, byte and deadline limits remain independent. Exceeding any cap returns a
classified limit-exceeded result with no groups and one safe diagnostic; never
truncate valid records or diagnostics to manufacture a partial result.

## Evidence requirements

Independent fixtures must exercise every collection, actual source paths, source
order, repeated URLs/IDs across windows, duplicate definitions, orphan references,
invalid context/history, malformed siblings and both input/output bounds. Record
whether each fixture is generated from a schema or captured from disposable
Firefox; no generated fixture may claim native-capture provenance. Re-run the
existing ingestion security cases and actual packaged browser import after
integration. This policy does not solve the restoration isolation race or enable
the normal restore gate.
