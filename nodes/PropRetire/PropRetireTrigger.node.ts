import { createHmac, timingSafeEqual } from 'node:crypto';
import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import { ask, credential } from './request';
import { table } from './table';

// Starts a workflow when PropRetire posts an event. Turning the workflow on
// adds a webhook for the one event chosen, and turning it off removes it.
// Each post is checked against the webhook's secret before it starts
// anything, and a Send test from Integrations starts nothing.

const [hookMethod, hookPath] = table.hook.split(' ');
const [unhookMethod, unhookPath] = table.unhook.split(' ');

// A post more than five minutes from when it was signed is refused, so one
// copied from a log can't be sent again later.
const window = 5 * 60;

const signed = (
	secret: string | undefined,
	timestamp: string | undefined,
	raw: string | undefined,
	signature: string | undefined,
): boolean => {
	if (!secret || !timestamp || !signature || raw === undefined) return false;
	const age = Math.abs(Date.now() / 1000 - Number(timestamp));
	if (!(age <= window)) return false;
	const want = `v1=${createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex')}`;
	const a = Buffer.from(want);
	const b = Buffer.from(String(signature));
	return a.length === b.length && timingSafeEqual(a, b);
};

interface File {
	kind: string;
	url: string;
	name: string;
	expiresAt: string;
}

// received is the event with each file's link and name under a plain name, as
// Zapier's triggers give them.
const received = (event: IDataObject): IDataObject => {
	const files = (event.files ?? []) as File[];
	const file = (kind: string) => files.find((one) => one.kind === kind) ?? null;
	const pdf = file('pdf');
	const csv = file('csv');
	return {
		...event,
		pdfUrl: pdf ? pdf.url : null,
		pdfName: pdf ? pdf.name : null,
		csvUrl: csv ? csv.url : null,
		csvName: csv ? csv.name : null,
		filesExpireAt: files.length > 0 ? files[0].expiresAt : null,
	};
};

export class PropRetireTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PropRetire Trigger',
		name: 'propRetireTrigger',
		// The mark has its own ground, so it reads the same on light and dark.
		icon: { light: 'file:propretire.svg', dark: 'file:propretire.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: '={{$parameter["event"]}}',
		description: 'Starts a workflow when something happens in your PropRetire business',
		defaults: { name: 'PropRetire Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: credential, required: true }],
		webhooks: [{ name: 'default', httpMethod: 'POST', responseMode: 'onReceived', path: 'webhook' }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				required: true,
				// The first event, as a test holds it.
				default: 'report_ready',
				options: table.events.map((event) => ({
					name: event.label,
					value: event.value,
					description: event.needsRead
						? `${event.help} The key needs Find clients and results.`
						: event.help,
				})),
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				return this.getWorkflowStaticData('node').hookId !== undefined;
			},
			async create(this: IHookFunctions): Promise<boolean> {
				const answer = await ask(this, hookMethod, hookPath, {
					body: { url: this.getNodeWebhookUrl('default'), event: this.getNodeParameter('event') as string },
				});
				const made = answer.body as IDataObject;
				const data = this.getWorkflowStaticData('node');
				data.hookId = made.id;
				data.secret = made.secret;
				return true;
			},
			// A webhook already gone, ended on Integrations or with its key, is
			// as the workflow asked.
			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				if (data.hookId !== undefined) {
					const path = unhookPath.replace(/\{\w+\}/, encodeURIComponent(String(data.hookId)));
					await ask(this, unhookMethod, path, { allow: [404] });
				}
				delete data.hookId;
				delete data.secret;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const request = this.getRequestObject();
		const { secret } = this.getWorkflowStaticData('node') as { secret?: string };
		const raw = Buffer.isBuffer(request.rawBody) ? request.rawBody.toString('utf8')
			: (request.rawBody as string | undefined);
		const timestamp = request.header('propretire-timestamp');
		const signature = request.header('propretire-signature');
		if (!signed(secret, timestamp, raw, signature)) {
			this.getResponseObject().status(401).end();
			return { noWebhookResponse: true };
		}
		const event = this.getBodyData();
		if (event.test) return {};
		return { workflowData: [this.helpers.returnJsonArray([received(event)])] };
	}
}

export const testing = { signed, received };
