/** The field flags that decide privacy, shared by the schema, the rule checker and the serializer. */
export interface FieldPrivacy {
  type: string;
  hidden?: boolean;
  personal?: boolean;
}

/**
 * Private fields never reach visitors (pages, the App API, caches) and rules can't use them. Emails and phones are
 * personal unless the schema says `"personal": false` (a shop's own public phone number).
 */
export function isPrivateField(field: FieldPrivacy): boolean {
  if (field.hidden === true || field.personal === true) {
    return true;
  }
  return (field.type === 'email' || field.type === 'phone') && field.personal !== false;
}
