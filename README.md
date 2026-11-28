# n8n-nodes-propretire

PropRetire nodes for [n8n](https://n8n.io). PropRetire keeps a property owner's documents, records, cashflow and reports in one place, for owners and the accountants, brokers and advisers who work with them.

With these nodes a workflow can add a firm's new clients to PropRetire, look up their properties and results, add drafts and documents, send reports and ask for records. The PropRetire Trigger starts a workflow when something happens, such as a report being sent.

## Install

In n8n, open **Settings**, **Community nodes**, select **Install**, enter `n8n-nodes-propretire` and install it.

## Credentials

1. In PropRetire, open **Account settings**, **Integrations**, and make a key. Tick what the workflow needs:
   - **Hear what happens** for the trigger.
   - **Find clients and results** to look up clients, properties, records and results.
   - **Add drafts** to add drafts and change a client.
   - **Send for you** to send reports, ask for records, add contacts and start schedules. These go to real people.
   - **Add documents** to upload a PDF or photo.
2. In n8n, create a **PropRetire API** credential and paste the key, which starts `pr_live_`, into **API Key**. Leave **Site** as it is.

n8n checks the key when you save it.

## Operations

| Operation | What it does | The key needs |
| --- | --- | --- |
| Find client | Up to 20 clients, newest first, by an email, your tool's ID or PropRetire's ID | Find clients and results |
| Add client | Adds a client | Any key |
| Update client | Changes a client's name or your tool's ID for them | Add drafts |
| Add contact | Saves one more address a report may go to | Send for you |
| Send report | Emails a report to the client's saved contacts | Send for you |
| Ask for records | Emails the client to ask for their records | Send for you |
| Start schedule | Reports that go on their own, to saved contacts | Send for you |
| Find property | The client's properties not sold, by name, street or suburb | Find clients and results |
| Find results | The position and current cashflow, with their headline figures | Find clients and results |
| Find records | The client's people, properties, loans and living costs, each with its ID | Find clients and results |
| Add drafts | Adds what your tool knows of a client as drafts that someone at your firm accepts or declines | Add drafts |
| Add document | Uploads a PDF or photo for the client, read into drafts in the background | Add documents |

A step n8n runs again sends nothing twice.

## Trigger events

Report sent, Pack sent, Response ready, Report email sent and Report email failed need **Hear what happens**. Client added, Request sent, Rental schedule confirmed, Drafts ready to review, Records changed, Coming up, Result ready and Document filed also need **Find clients and results**.

Turning a workflow on adds a webhook in PropRetire for its event, and turning it off removes it. n8n must be on a public https address. Each post is checked against the webhook's secret and refused if it is more than five minutes old. A **Send test** from PropRetire's Integrations page starts nothing.

## Examples

**Add each new client from your CRM.** Start with your CRM's trigger for a new contact. Add **PropRetire**, **Add client**, and map Name, Last name, Email and your CRM's ID into **ID in your tool**. Nothing is sent to the client.

**File each report.** Start with **PropRetire Trigger** and **Report sent**. Add an **HTTP Request** node that downloads `{{ $json.pdfUrl }}`, then save the file to your document system with `{{ $json.pdfName }}` as its name. The link lasts until `filesExpireAt`.

**Read a client's statements in.** Start with your email or storage trigger for a new PDF. Add **PropRetire**, **Find client** by the sender's email, then **Add document** with the client's ID and the PDF's binary field. **Drafts ready to review** tells you when its drafts are in.

## Compatibility

Tested with n8n 2. Needs Node.js 22 or later.

## Develop

`nodes/PropRetire/steps.json` and the icon are written from PropRetire's API spec, so change them there, not by hand.

```sh
npm ci
npm test    # builds, then runs the nodes against a stand-in server
npm run lint
```

## Links

- [PropRetire and n8n](https://www.propretire.com.au/integrations/n8n)
- [n8n community nodes](https://docs.n8n.io/integrations/community-nodes/)

## Licence

[MIT](LICENSE.md)
