export const ROOM_NAME_LIMIT = 40;

/** Names are also used in the [participant] header of native chat messages. */
export function hostNameError(name: string): string | undefined {
  if (name.length > ROOM_NAME_LIMIT)
    return `Use up to ${ROOM_NAME_LIMIT} characters.`;
  if (/[[\]\p{Cc}]/u.test(name)) return "Use one line without square brackets.";
  if (/^(host agent|room consultation|room conversation)$/i.test(name))
    return "This name is reserved for the room. Choose another name.";
}

export const ROOM_TITLE_LIMIT = 120;
export const ROOM_DESCRIPTION_LIMIT = 280;
