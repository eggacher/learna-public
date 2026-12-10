/** 分区标题与可选右侧说明。 */
import React from "react";
import { Label } from "./Label";
import { Row } from "./Row";

export function Section({
  title,
  trailing,
}: {
  title: string;
  trailing?: string;
}) {
  return (
    <Row style={{ justifyContent: "space-between" }}>
      <Label size={18} bold>
        {title}
      </Label>
      {trailing && (
        <Label muted size={12}>
          {trailing}
        </Label>
      )}
    </Row>
  );
}
