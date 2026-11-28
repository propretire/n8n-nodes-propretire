import { createHash } from 'node:crypto';
import type {
	IDataObject,
	IExecuteFunctions,
	INodeExecutionData,
	INodeProperties,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { ask, credential, operationId } from './request';
import type { Field, Step } from './table';
import { table } from './table';

// PropRetire's actions and searches. Each is one step of steps.json, which
// the backend's test writes from the API spec, so a field here is the API's
// own field under its own name.

// property is one field as n8n draws it. A list of objects is a set of rows,
// and an optional field sits under Additional Fields.
const property = (field: Field): INodeProperties => {
	const base = { displayName: field.label, name: field.name, description: field.help };
	if (field.fields) {
		return {
			...base,
			type: 'fixedCollection',
			typeOptions: { multipleValues: true },
			default: {},
			options: [{ name: 'items', displayName: field.label, values: field.fields.map(property) }],
		};
	}
	if (field.choices) {
		const options: INodePropertyOptions[] = field.choices.map((one) => ({
			name: one.label,
			value: one.value,
		}));
		return field.list
			? { ...base, type: 'multiOptions', options, default: [] }
			: { ...base, type: 'options', options, default: field.required ? options[0].value : '' };
	}
	if (field.list) {
		return { ...base, type: 'string', typeOptions: { multipleValues: true }, default: [] };
	}
	switch (field.type) {
		case 'integer':
			return { ...base, type: 'number', typeOptions: { numberPrecision: 0 }, default: 0 };
		case 'number':
			return { ...base, type: 'number', default: 0 };
		case 'boolean':
			return { ...base, type: 'boolean', default: false };
		case 'date':
			return { ...base, type: 'string', placeholder: 'YYYY-MM-DD', default: '' };
		default:
			return { ...base, type: 'string', default: '' };
	}
};

// Add document reads its file from the item, so it asks which binary field
// holds it, and what kind of document it is where you know.
const upload = (step: Step): boolean => step.finish !== undefined;
const uploadFields: Field[] = [
	{
		name: 'binaryPropertyName',
		label: 'Input Binary Field',
		help: 'The binary field holding the PDF or photo, as an earlier node names it.',
		type: 'string',
		required: true,
	},
];
const fieldsOf = (step: Step): Field[] =>
	upload(step)
		? [...uploadFields, ...step.fields.filter((f) => f.in !== 'body' || f.name === 'kind')]
		: step.fields;

const properties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		options: table.steps.map((step) => ({
			name: step.label,
			value: step.id,
			description: step.help,
			action: step.label,
		})),
		// The first step, as a test holds it.
		default: 'findClients',
	},
];
for (const step of table.steps) {
	const show = { displayOptions: { show: { operation: [step.id] } } };
	const fields = fieldsOf(step);
	for (const field of fields.filter((f) => f.required)) {
		properties.push({ ...property(field), required: true, ...show });
	}
	const more = fields.filter((f) => !f.required);
	if (more.length > 0) {
		properties.push({
			displayName: 'Additional Fields',
			name: 'additionalFields',
			type: 'collection',
			placeholder: 'Add Field',
			default: {},
			options: more.map(property),
			...show,
		});
	}
}

type Held = IDataObject | IDataObject[] | string | number | boolean | string[] | null | undefined;

// value is what n8n holds for a field as the API takes it: a set of rows
// becomes a list, and an empty optional field is left out.
const value = (field: Field, held: Held): Held => {
	if (field.fields) {
		const rows = ((held as IDataObject | undefined)?.items ?? []) as IDataObject[];
		return rows.map((row) => objectOf(field.fields ?? [], row));
	}
	return held;
};
const empty = (v: Held): boolean =>
	v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
// n8n fills every field of a row with its default, so in a row an optional
// field still at its default was never set: a loan's limit isn't 0.
const objectOf = (fields: Field[], held: IDataObject): IDataObject => {
	const out: IDataObject = {};
	for (const field of fields) {
		const v = value(field, held[field.name] as Held);
		if (empty(v) || (!field.required && v === property(field).default)) continue;
		out[field.name] = v as IDataObject[keyof IDataObject];
	}
	return out;
};

const pathOf = (path: string, values: IDataObject): string =>
	path.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(String(values[name] ?? '')));

// addDocument starts an upload, posts the file where PropRetire says, and
// finishes it. A file the client already has starts nothing and says so.
const addDocument = async (
	context: IExecuteFunctions,
	step: Step,
	i: number,
	values: IDataObject,
): Promise<IDataObject | IDataObject[]> => {
	const field = String(values.binaryPropertyName);
	const binary = context.helpers.assertBinaryData(i, field);
	const bytes = await context.helpers.getBinaryDataBuffer(i, field);
	const name = binary.fileName ?? 'document';
	const started = await ask(context, 'POST', pathOf(step.path, values), {
		body: {
			name,
			bytes: bytes.length,
			contentType: binary.mimeType,
			sha256: createHash('sha256').update(bytes).digest('hex'),
			...(values.kind ? { kind: values.kind } : {}),
		},
		itemIndex: i,
	});
	const begun = started.body as IDataObject;
	if (begun.duplicate) return begun;
	const form = new FormData();
	for (const [key, one] of Object.entries((begun.fields ?? {}) as Record<string, string>)) {
		form.append(key, one);
	}
	form.append('file', new Blob([new Uint8Array(bytes)], { type: binary.mimeType }), name);
	const posted = (await context.helpers.httpRequest({
		method: 'POST',
		url: String(begun.url),
		body: form as unknown as IDataObject,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
	})) as { statusCode: number };
	if (posted.statusCode < 200 || posted.statusCode >= 300) {
		throw new NodeOperationError(context.getNode(), `The file was not taken (${posted.statusCode}).`, {
			itemIndex: i,
		});
	}
	const [method, finish] = (step.finish ?? '').split(' ');
	const done = await ask(context, method, pathOf(finish, { ...values, uploadId: begun.uploadId }), {
		body: {},
		itemIndex: i,
	});
	return done.body;
};

// send is one step for one item: its path, its query and its body.
const send = async (
	context: IExecuteFunctions,
	step: Step,
	i: number,
): Promise<IDataObject | IDataObject[]> => {
	const more = context.getNodeParameter('additionalFields', i, {}) as IDataObject;
	const values: IDataObject = {};
	for (const field of fieldsOf(step)) {
		const held = (field.required ? context.getNodeParameter(field.name, i) : more[field.name]) as Held;
		const v = value(field, held);
		if (!empty(v)) values[field.name] = v as IDataObject[keyof IDataObject];
	}
	if (upload(step)) return await addDocument(context, step, i, values);
	const qs: IDataObject = {};
	let body: IDataObject = {};
	for (const field of step.fields) {
		if (!(field.name in values)) continue;
		if (field.in === 'query') qs[field.name] = values[field.name];
		if (field.in === 'body') body[field.name] = values[field.name];
	}
	if (step.one) body = { [step.one]: [body] };
	if (step.operationId) {
		body.operationId = operationId(context.getExecutionId(), context.getNode().id, step.id, i);
	}
	const hasBody = step.method !== 'GET' && step.method !== 'DELETE';
	const answer = await ask(context, step.method, pathOf(step.path, values), {
		qs,
		body: hasBody ? body : undefined,
		itemIndex: i,
	});
	return answer.body;
};

export class PropRetire implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'PropRetire',
		name: 'propRetire',
		// The mark has its own ground, so it reads the same on light and dark.
		icon: { light: 'file:propretire.svg', dark: 'file:propretire.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description: "Add and find a business's clients, add drafts and documents, and send reports",
		defaults: { name: 'PropRetire' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: credential, required: true }],
		properties,
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const out: INodeExecutionData[] = [];
		for (let i = 0; i < items.length; i++) {
			try {
				const id = this.getNodeParameter('operation', i) as string;
				const step = table.steps.find((one) => one.id === id);
				if (step === undefined) {
					throw new NodeOperationError(this.getNode(), `There is no operation ${id}.`, { itemIndex: i });
				}
				const answer = await send(this, step, i);
				const rows = Array.isArray(answer) ? answer : [answer ?? {}];
				for (const json of rows) out.push({ json, pairedItem: { item: i } });
			} catch (error) {
				if (!this.continueOnFail()) {
					// A refusal is already a NodeApiError, which n8n hands back as it
					// is; anything else is wrapped so n8n shows which item it was.
					if (error instanceof NodeApiError) throw new NodeApiError(this.getNode(), error as unknown as JsonObject);
					throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
				}
				// n8n's error output takes an item whose keys are only error,
				// message and details.
				out.push({
					json: { error: (error as Error).message, details: (error as { description?: string }).description },
					pairedItem: { item: i },
				});
			}
		}
		return [out];
	}
}

export const testing = { properties, send, objectOf };
