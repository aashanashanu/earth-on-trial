# AWS infrastructure

The Terraform configuration in [infrastructure/aws](../infrastructure/aws) describes a single-instance hackathon deployment. It does not imply that resources have been provisioned or that the deployed voice path has been validated. Follow the [deployment instructions](../README.md#optional-hackathon-deployment-on-aws) only after cost approval.

## Terraform modules

The root configuration supplies the AWS provider, variables, outputs, and module wiring. Local modules group resources by responsibility:

| Module | Responsibility |
| --- | --- |
| [network](../infrastructure/aws/modules/network) | VPC, subnets, routing, NAT, and the API security group. |
| [storage](../infrastructure/aws/modules/storage) | DynamoDB tables, ECR repository, and API log group. |
| [compute](../infrastructure/aws/modules/compute) | EC2 instance, instance role, and bootstrap. |
| [delivery](../infrastructure/aws/modules/delivery) | S3 dashboard, CloudFront distribution and VPC origin, and public URL parameter. |
| [github-deploy](../infrastructure/aws/modules/github-deploy) | Optional GitHub OIDC deployment role and policy. |

Existing root input and output names are unchanged. The root [moved.tf](../infrastructure/aws/moved.tf) maps the previous resource addresses into these modules, including every DynamoDB table and optional deployment role. Terraform applies these address changes when planning and applying against existing state.

For an existing deployment, securely back up its state, run `terraform init` from `infrastructure/aws` to register the local modules, and review `terraform plan` before applying. The plan should show moves rather than replacements caused by the refactor; investigate any proposed creates, updates, or deletes, including unrelated drift or AMI changes, before proceeding. The mappings do not themselves provision resources, and a live migration has not been verified.

## Topology

```mermaid
flowchart TB
    client[Browser / Twilio] -->|HTTPS / WSS| cf[CloudFront distribution]
    cf -->|origin access control| s3[Private dashboard bucket]
    cf -->|VPC origin, HTTP :3000| ec2[Private EC2 instance: API container]
    subgraph VPC["VPC: one availability zone"]
        ec2 --> nat[NAT gateway in public subnet]
    end
    nat --> twilio[Twilio APIs]
    nat --> ssm[Systems Manager]
    nat --> db[(DynamoDB tables)]
    nat --> bedrock[Bedrock]
    nat --> ecr[ECR image]
    nat --> logs[CloudWatch Logs]
```

The diagram is logical: AWS service access from the private instance uses the NAT gateway in the configured route table. The dashboard is in S3, while the API and WebSocket use an EC2 VPC origin. CloudFront redirects dashboard HTTP requests to HTTPS and requires HTTPS for API paths. The CloudFront-to-EC2 hop is **HTTP**, not end-to-end TLS. EC2 has no public IP or SSH ingress; its security group permits port 3000 from the CloudFront managed origin-facing prefix list, which is broader than a single distribution.

## Resources and defaults

| Resource | Purpose and configuration |
| --- | --- |
| VPC and subnets | `10.40.0.0/16`, one public and one private subnet in the same supported availability zone; internet gateway and one NAT gateway with an Elastic IP. |
| EC2 | One `t3.small` x86_64 Amazon Linux 2023 instance by default; encrypted 20 GiB gp3 root volume and IMDSv2 required. No autoscaling or redundancy. |
| CloudFront | Default AWS-provided hostname; private S3 dashboard through origin access control; `/api/*`, `/voice/*`, and `/health` forwarded to the VPC origin with caching disabled. |
| S3 | Private dashboard bucket with public access blocked. |
| ECR | API image repository; mutable tags and image scanning on push. |
| DynamoDB | On-demand `state`, `calls`, and `evidence` tables; string `pk` partition key and TTL on `expiresAt`. |
| Systems Manager | Public URL parameter, operator-created secret parameters, instance management, and deployment restart commands. |
| CloudWatch Logs | API log group with seven-day retention. |
| IAM | Instance role for the configured tables, Nova profile, ECR, parameters, logs, and Systems Manager; optional GitHub OIDC deployment role. |

Defaults are `us-east-2`, deployment name `earth-on-trial`, profile `us.amazon.nova-2-lite-v1:0`, a 240-second call duration, and three concurrent calls. Terraform variables and validation are defined in [variables.tf](../infrastructure/aws/variables.tf); outputs are in [outputs.tf](../infrastructure/aws/outputs.tf).

## Bootstrap and secrets

EC2 user data installs Docker and starts a systemd service. On each start, the service obtains the CloudFront URL and allowed secret parameters, constructs a root-only environment file under `/run`, pulls the ECR `latest` image, and runs the API. It retries after failures; the image and URL may not exist during the first attempts. See [user-data.sh.tftpl](../infrastructure/aws/modules/compute/user-data.sh.tftpl).

Create Twilio and demo-access parameters separately as single-line SecureString values using the default AWS-managed SSM key. Do not put secret values in Terraform inputs, state, GitHub variables, or committed files. The API's instance role and any operator with sufficient SSM access can read these parameters.

## State and lifecycle

- Terraform defaults to local state. Protect and back up the state; configure a secured remote backend for shared use. Keep the provider lock file under version control.
- Changing instance user data causes EC2 replacement. A single-instance deployment has downtime, and restarts lose active call state.
- Terraform does not provision the GitHub OIDC identity provider. Supply the ARN of an existing provider to enable the optional deployment role. Keep that variable configured for future plans.
- The NAT gateway and instance accrue charges while idle; destroying the stack deletes the report tables. Non-empty dashboard buckets and ECR repositories must be emptied separately before destroy can complete. Secret parameters created outside Terraform also require separate cleanup.

For rollout, troubleshooting, and teardown, see [operations](operations.md). This setup is not highly available, has no configured hard budget cap, and needs approved live validation before a public demo.
