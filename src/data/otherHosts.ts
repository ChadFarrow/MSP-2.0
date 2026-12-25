/** A place for an artist's files that somebody uses, shown below the Cloudflare R2 guide. */
export interface OtherHost {
  name: string;
  url: string;
  price: string;
  /** Does it ask for a payment card? */
  card: string;
  /** Can the artist use a web name of their own? */
  ownName: string;
  /** Can the artist upload the whole folder `music`? */
  folder: string;
  /** Who sent it. Only with their yes. */
  sentBy: string;
  /** The day (YYYY-MM-DD) on which "Check my files" in MSP last passed with a real song there. */
  checked: string;
}

/** Add a place only after that check has passed. An empty list shows the example. */
export const OTHER_HOSTS: OtherHost[] = [];
