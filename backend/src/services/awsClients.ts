import ddb = require('@aws-sdk/lib-dynamodb');
import dynamo = require('@aws-sdk/client-dynamodb');
import bedrock = require('@aws-sdk/client-bedrock-runtime');
import s3 = require('@aws-sdk/client-s3');
import transcribe = require('@aws-sdk/client-transcribe');
import sns = require('@aws-sdk/client-sns');
import polly = require('@aws-sdk/client-polly');
import rekognition = require('@aws-sdk/client-rekognition');
import sesv2 = require('@aws-sdk/client-sesv2');

/**
 * AWS SDK v3 clients. Credentials come from the default provider chain:
 * AWS_PROFILE=safehaven locally, the task role on Fargate. No keys in code.
 */
export interface AwsClients {
  docs: ddb.DynamoDBDocumentClient;
  bedrock: bedrock.BedrockRuntimeClient;
  s3: s3.S3Client;
  transcribe: transcribe.TranscribeClient;
  sns: sns.SNSClient;
  polly: polly.PollyClient;
  rekognition: rekognition.RekognitionClient;
  ses: sesv2.SESv2Client;
}

export function createAwsClients(region: string): AwsClients {
  return {
    docs: ddb.DynamoDBDocumentClient.from(new dynamo.DynamoDBClient({ region }), {
      marshallOptions: { removeUndefinedValues: true },
    }),
    bedrock: new bedrock.BedrockRuntimeClient({ region }),
    s3: new s3.S3Client({ region }),
    transcribe: new transcribe.TranscribeClient({ region }),
    sns: new sns.SNSClient({ region }),
    polly: new polly.PollyClient({ region }),
    rekognition: new rekognition.RekognitionClient({ region }),
    ses: new sesv2.SESv2Client({ region }),
  };
}

