import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

// The connection: a key made on PropRetire's Integrations page, sent as a
// Bearer token, and checked by the key reading itself.
export class PropRetireApi implements ICredentialType {
	name = 'propRetireApi';

	displayName = 'PropRetire API';

	// The mark has its own ground, so it reads the same on light and dark.
	icon: Icon = {
		light: 'file:../nodes/PropRetire/propretire.svg',
		dark: 'file:../nodes/PropRetire/propretire.svg',
	};

	documentationUrl = 'https://www.propretire.com.au/integrations/n8n';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'Make a key in PropRetire, in Account settings, Integrations. It starts pr_live_.',
		},
		{
			displayName: 'Site',
			name: 'site',
			type: 'string',
			default: 'https://www.propretire.com.au',
			description: 'Leave as it is unless PropRetire gives you another address.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: { headers: { Authorization: '=Bearer {{$credentials.apiKey}}' } },
	};

	test: ICredentialTestRequest = {
		request: { baseURL: '={{$credentials.site.replace(/\\/+$/, "")}}/api/v1', url: '/key' },
	};
}
