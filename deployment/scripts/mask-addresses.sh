#!/bin/bash
#
# Has GitHub mask an environment's Elastic IP and its database's address in the rest of a workflow's logs, which are
# public. Those that don't exist, e.g. before the first deploy, are skipped.
#
# Usage: mask-addresses.sh <environment>

set -euo pipefail
stack_name=parking-radio-$1

ips=$(aws ec2 describe-addresses --filters "Name=tag:Name,Values=$stack_name" \
  --query 'Addresses[].PublicIp' --output text)
# Not with --db-instance-identifier, which fails when there's no such database.
databases=$(aws rds describe-db-instances \
  --query "DBInstances[?DBInstanceIdentifier=='$stack_name'].Endpoint.Address" --output text)

[[ -n $ips ]] || echo "$stack_name has no Elastic IP to mask"
[[ -n $databases ]] || echo "$stack_name has no database address to mask"

# With dashes too, as in the Elastic IP's public DNS name.
for address in $ips ${ips//./-} $databases; do
  echo "::add-mask::$address"
done
