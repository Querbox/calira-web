import { useStorageIssue } from '../lib/store'

export default function StorageWarning() {
  const issue = useStorageIssue()
  if (!issue) return null

  return (
    <aside className="storage-warning" role="alert">
      <strong>Speicherproblem</strong>
      <p>{issue.message}</p>
      {issue.kind === 'corrupt' && (
        <p>Du kannst eine bekannte Sicherung unter „Mehr“ importieren. Setze die Daten nur zurück, wenn du die vorhandenen Einträge bewusst verwerfen möchtest.</p>
      )}
    </aside>
  )
}
