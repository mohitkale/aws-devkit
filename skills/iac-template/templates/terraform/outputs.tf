output "bucket_name" {
  description = "Private data bucket."
  value       = aws_s3_bucket.data.bucket
}

output "app_role_arn" {
  description = "Role for the workload that reads and writes the bucket."
  value       = aws_iam_role.app.arn
}
